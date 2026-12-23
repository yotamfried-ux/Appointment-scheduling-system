/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import { Pool, types as pgTypes, type PoolClient, type QueryResult } from "pg";
import { DbUnavailableError, withDbDeadline } from "@/platform/db-timeout";
import { compileOrder, compileSelect, parseLogic, quoteColumnRef, quoteIdent } from "@/lib/db/pg-select";
import {
  unsupportedError,
  type DbError,
  type DbQueryBuilder,
  type DbResult,
  type DbClient,
} from "@/lib/db/types";

export interface PgSessionContext {
  userId: string;
  jwt: Record<string, unknown>;
}

export type PgTxRunner = <T>(
  work: (client: Pick<PoolClient, "query">) => Promise<T>,
  signal?: AbortSignal,
) => Promise<T>;

function toDbError(err: unknown): DbError {
  if (err && typeof err === "object") {
    const e = err as {
      message?: string;
      code?: string;
      detail?: string;
      hint?: string;
      status?: number;
    };
    return {
      message: e.message ?? "Database query failed",
      code: e.code,
      details: e.detail,
      hint: e.hint,
      status: e.status ?? 500,
    };
  }
  return { message: String(err), status: 500 };
}

export function getDatabaseUrl(): string | undefined {
  const url = process.env.DATABASE_URL?.trim() || process.env.CLOUD_SQL_DATABASE_URL?.trim();
  return url && url.length > 0 ? url : undefined;
}

export function getServiceDatabaseUrl(): string | undefined {
  const url =
    process.env.SERVICE_DATABASE_URL?.trim() ||
    process.env.CLOUD_SQL_SERVICE_DATABASE_URL?.trim() ||
    process.env.TORI_SERVICE_DATABASE_URL?.trim();
  return url && url.length > 0 ? url : getDatabaseUrl();
}

// The services were written against JSON rows: timestamps are ISO strings, dates are plain `YYYY-MM-DD` (a JS Date would shift them by the
// server's time zone), counters and sums are numbers. node-postgres returns Date objects and strings by default.
const { DATE, TIMESTAMP, TIMESTAMPTZ, INT8, NUMERIC } = pgTypes.builtins;
const iso = (oid: number) => (v: string) => {
  const d = (pgTypes.getTypeParser(oid) as (v: string) => Date | number)(v);
  return d instanceof Date ? d.toISOString() : v;
};
const PARSERS = new Map<number, (v: string) => unknown>([
  [DATE, (v) => v],
  [TIMESTAMP, iso(TIMESTAMP)],
  [TIMESTAMPTZ, iso(TIMESTAMPTZ)],
  [INT8, Number],
  [NUMERIC, Number],
]);
export const jsonLikeTypes = {
  getTypeParser: (oid: number, format?: "text" | "binary") => (format !== "binary" && PARSERS.get(oid)) || pgTypes.getTypeParser(oid, format as "text"),
} as unknown as typeof pgTypes;

const pools = new Map<string, Pool>();
const servicePools = new Map<string, Pool>();

function getOrCreatePool(cache: Map<string, Pool>, connectionString: string): Pool {
  let pool = cache.get(connectionString);
  if (!pool) {
    pool = new Pool({
      connectionString,
      types: jsonLikeTypes,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    cache.set(connectionString, pool);
  }
  return pool;
}

export function getPgPool(): Pool {
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    throw new Error("system-db is not configured");
  }
  return getOrCreatePool(pools, connectionString);
}

/**
 * Dedicated connection pool for the `tori_service` role.
 * Used ONLY by explicit server/admin/cron/webhook/identity-sync paths,
 * never by user-facing requests.
 */
export function getServicePgPool(): Pool {
  const connectionString = getServiceDatabaseUrl();
  if (!connectionString) {
    throw new Error("system-db is not configured");
  }
  return getOrCreatePool(servicePools, connectionString);
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DbUnavailableError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DbUnavailableError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Executes `work` inside a single PostgreSQL transaction on a single pooled client:
 *   BEGIN -> set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)
 *         -> work(client) -> COMMIT
 * Rolls back and releases the client on any error so the pool never leaks connections or GUC state.
 * Unauthenticated calls explicitly set both GUCs to empty strings.
 * The whole transaction has a deadline (platform/db-timeout.ts): a frozen database fails the call instead of hanging it.
 */
export async function runInPgTransaction<T>(
  pool: Pick<Pool, "connect">,
  session: PgSessionContext | null | undefined,
  work: (client: Pick<PoolClient, "query">) => Promise<T>,
  callerSignal?: AbortSignal,
): Promise<T> {
  return withDbDeadline(async (signal) => {
    if (signal.aborted) throw new DbUnavailableError();
    const connecting = pool.connect();
    const client = await raceAbort(connecting, signal).catch((err) => {
      if (signal.aborted) connecting.then((late) => late.release(), () => undefined); // arrived after we gave up: back to the pool, not leaked
      throw err;
    });
    let broken = false;
    try {
      await raceAbort(client.query("BEGIN"), signal);
      const userId = session?.userId ?? "";
      const jwtJson = session?.jwt ? JSON.stringify(session.jwt) : "";
      await raceAbort(
        client.query(
          "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
          [userId, jwtJson],
        ),
        signal,
      );
      const result = await raceAbort(work(client), signal);
      await raceAbort(client.query("COMMIT"), signal);
      return result;
    } catch (err) {
      if (signal.aborted) {
        broken = true; // a statement may still be running on it: a ROLLBACK would wait behind it, so the connection is closed instead
      } else {
        try {
          await raceAbort(client.query("ROLLBACK"), signal);
        } catch {
          broken = true;
        }
      }
      throw err;
    } finally {
      client.release(broken);
    }
  }, callerSignal);
}

export async function pgQuery<T extends Record<string, any> = Record<string, any>>(
  text: string,
  values?: unknown[],
  signal?: AbortSignal,
  session?: PgSessionContext | null,
  poolOverride?: Pick<Pool, "connect">,
): Promise<QueryResult<T>> {
  const pool = poolOverride ?? getPgPool();
  return runInPgTransaction(pool, session, (client) => client.query<T>(text, values), signal);
}

export async function pingDatabase(timeoutMs = 2000): Promise<boolean> {
  const res = await pgQuery<{ ok: number }>(
    "SELECT 1 AS ok",
    undefined,
    AbortSignal.timeout(timeoutMs),
  );
  return res.rows.length > 0 && res.rows[0].ok === 1;
}

interface FilterClause {
  sql: (addParam: (v: unknown) => string) => string;
}

class PgTableQueryBuilder<T = any[]> implements DbQueryBuilder<T> {
  private readonly schemaName: string;
  private readonly relationName: string;
  private readonly runTx: PgTxRunner;
  private action: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private selectCols = "*";
  private wantReturning = false;
  private wantCount = false;
  private headOnly = false;
  private payload: Record<string, any> | Record<string, any>[] | null = null;
  private upsertOptions?: { onConflict?: string; ignoreDuplicates?: boolean };
  private filters: FilterClause[] = [];
  private orders: string[] = [];
  private limitVal?: number;
  private offsetVal?: number;
  private signal?: AbortSignal;
  private buildError?: unknown;
  private mode: "many" | "single" | "maybeSingle" | "csv" = "many";

  constructor(schemaName: string, relationName: string, runTx: PgTxRunner) {
    this.schemaName = schemaName;
    this.relationName = relationName;
    this.runTx = runTx;
  }

  private get qualifiedTable(): string {
    return `${quoteIdent(this.schemaName)}.${quoteIdent(this.relationName)}`;
  }

  select(columns = "*", options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): DbQueryBuilder<any[]> {
    try {
      const compiled = compileSelect(this.relationName, columns, this.schemaName, this.qualifiedTable);
      this.selectCols = compiled.list;
      for (const clause of compiled.required) this.filters.push({ sql: () => clause });
    } catch (err) {
      this.buildError = err; // reported as { error } by execute(), like every other database error
    }
    if (this.action !== "select") {
      this.wantReturning = true;
    }
    if (options?.count) this.wantCount = true;
    if (options?.head) this.headOnly = true;
    return this as unknown as DbQueryBuilder<any[]>;
  }

  insert(values: Record<string, any> | Record<string, any>[]): DbQueryBuilder<any[]> {
    this.action = "insert";
    this.payload = values;
    return this as unknown as DbQueryBuilder<any[]>;
  }

  update(values: Record<string, any>): DbQueryBuilder<any[]> {
    this.action = "update";
    this.payload = values;
    return this as unknown as DbQueryBuilder<any[]>;
  }

  upsert(
    values: Record<string, any> | Record<string, any>[],
    options?: { onConflict?: string; ignoreDuplicates?: boolean },
  ): DbQueryBuilder<any[]> {
    this.action = "upsert";
    this.payload = values;
    this.upsertOptions = options;
    return this as unknown as DbQueryBuilder<any[]>;
  }

  delete(): DbQueryBuilder<any[]> {
    this.action = "delete";
    return this as unknown as DbQueryBuilder<any[]>;
  }

  eq(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} = ${p(val)}` });
    return this;
  }

  neq(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} <> ${p(val)}` });
    return this;
  }

  gt(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} > ${p(val)}` });
    return this;
  }

  gte(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} >= ${p(val)}` });
    return this;
  }

  lt(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} < ${p(val)}` });
    return this;
  }

  lte(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} <= ${p(val)}` });
    return this;
  }

  like(col: string, pattern: string): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} LIKE ${p(pattern)}` });
    return this;
  }

  ilike(col: string, pattern: string): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} ILIKE ${p(pattern)}` });
    return this;
  }

  is(col: string, val: boolean | null): DbQueryBuilder<T> {
    this.filters.push({
      sql: () => {
        if (val === null) return `${quoteColumnRef(col)} IS NULL`;
        return val ? `${quoteColumnRef(col)} IS TRUE` : `${quoteColumnRef(col)} IS FALSE`;
      },
    });
    return this;
  }

  in(col: string, vals: unknown[]): DbQueryBuilder<T> {
    this.filters.push({
      sql: (p) => {
        if (!Array.isArray(vals) || vals.length === 0) return "FALSE";
        const placeholders = vals.map((v) => p(v)).join(", ");
        return `${quoteColumnRef(col)} IN (${placeholders})`;
      },
    });
    return this;
  }

  contains(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} @> ${p(val)}` });
    return this;
  }

  containedBy(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} <@ ${p(val)}` });
    return this;
  }

  overlaps(col: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => `${quoteColumnRef(col)} && ${p(val)}` });
    return this;
  }

  not(col: string, op: string, val: unknown): DbQueryBuilder<T> {
    this.filters.push({
      sql: (p) => {
        const q = quoteColumnRef(col);
        if (op === "is" && val === null) return `${q} IS NOT NULL`;
        if (op === "eq") return `NOT (${q} = ${p(val)})`;
        if (op === "in" && Array.isArray(val)) {
          if (val.length === 0) return "TRUE";
          return `${q} NOT IN (${val.map((v) => p(v)).join(", ")})`;
        }
        return `NOT (${q} = ${p(val)})`;
      },
    });
    return this;
  }

  or(expr: string): DbQueryBuilder<T> {
    this.filters.push({ sql: (p) => parseLogic(expr, p) });
    return this;
  }

  filter(col: string, op: string, val: unknown): DbQueryBuilder<T> {
    switch (op) {
      case "eq":
        return this.eq(col, val);
      case "neq":
        return this.neq(col, val);
      case "gt":
        return this.gt(col, val);
      case "gte":
        return this.gte(col, val);
      case "lt":
        return this.lt(col, val);
      case "lte":
        return this.lte(col, val);
      case "like":
        return this.like(col, String(val));
      case "ilike":
        return this.ilike(col, String(val));
      case "is":
        return this.is(col, val as boolean | null);
      default:
        return this.eq(col, val);
    }
  }

  match(query: Record<string, unknown>): DbQueryBuilder<T> {
    for (const [k, v] of Object.entries(query)) {
      if (v === null) this.is(k, null);
      else this.eq(k, v);
    }
    return this;
  }

  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }): DbQueryBuilder<T> {
    const dir = opts?.ascending === false ? "DESC" : "ASC";
    const nulls =
      opts?.nullsFirst === true ? " NULLS FIRST" : opts?.nullsFirst === false ? " NULLS LAST" : "";
    this.orders.push(`${compileOrder(this.relationName, col, this.schemaName, this.qualifiedTable)} ${dir}${nulls}`);
    return this;
  }

  limit(count: number): DbQueryBuilder<T> {
    this.limitVal = count;
    return this;
  }

  range(from: number, to: number): DbQueryBuilder<T> {
    this.offsetVal = Math.max(0, from);
    this.limitVal = Math.max(0, to - from + 1);
    return this;
  }

  abortSignal(signal: AbortSignal): DbQueryBuilder<T> {
    this.signal = signal;
    return this;
  }

  returns<R = any>(): DbQueryBuilder<R> {
    return this as unknown as DbQueryBuilder<R>;
  }

  async single(): Promise<DbResult<any>> {
    this.mode = "single";
    return this.execute();
  }

  async maybeSingle(): Promise<DbResult<any>> {
    this.mode = "maybeSingle";
    return this.execute();
  }

  async csv(): Promise<DbResult<string>> {
    this.mode = "csv";
    return this.execute() as Promise<DbResult<string>>;
  }

  then<TResult1 = DbResult<T | null>, TResult2 = never>(
    onfulfilled?: ((value: DbResult<T | null>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return (this.execute() as Promise<DbResult<T | null>>).then(onfulfilled, onrejected);
  }

  private async execute(): Promise<DbResult<any>> {
    const params: unknown[] = [];
    const addParam = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };

    try {
      if (this.buildError) throw this.buildError;
      const whereSql =
        this.filters.length > 0
          ? ` WHERE ${this.filters.map((f) => f.sql(addParam)).join(" AND ")}`
          : "";

      let sql = "";
      let totalCount: number | null = null;

      if (this.action === "select") {
        let countSql: string | null = null;
        if (this.wantCount) {
          countSql = `SELECT COUNT(*)::text AS c FROM ${this.qualifiedTable}${whereSql}`;
        }
        sql = `SELECT ${this.selectCols} FROM ${this.qualifiedTable}${whereSql}`;
        if (this.orders.length > 0) sql += ` ORDER BY ${this.orders.join(", ")}`;
        if (this.limitVal !== undefined) sql += ` LIMIT ${Math.floor(this.limitVal)}`;
        if (this.offsetVal !== undefined) sql += ` OFFSET ${Math.floor(this.offsetVal)}`;

        return await this.runTx(async (client) => {
          if (countSql) {
            const countRes = await client.query<{ c: string }>(countSql, params);
            totalCount = Number(countRes.rows[0]?.c ?? 0);
            if (this.headOnly) {
              return { data: null, error: null, count: totalCount, status: 200, statusText: "OK" };
            }
          }
          const res = await client.query(sql, params);
          return this.formatResult(res.rows, totalCount);
        }, this.signal);
      } else if (this.action === "insert" || this.action === "upsert") {
        const rows = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
        if (rows.length === 0) {
          return { data: [], error: null, status: 200, statusText: "OK" };
        }
        const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
        const colList = cols.map(quoteIdent).join(", ");
        const valueTuples = rows
          .map((r) => `(${cols.map((c) => (r[c] === undefined ? "DEFAULT" : addParam(r[c]))).join(", ")})`)
          .join(", ");
        sql = `INSERT INTO ${this.qualifiedTable} (${colList}) VALUES ${valueTuples}`;
        if (this.action === "upsert") {
          const conflictCols = (this.upsertOptions?.onConflict ?? "id")
            .split(",")
            .map((c) => quoteIdent(c.trim()))
            .join(", ");
          if (this.upsertOptions?.ignoreDuplicates) {
            sql += ` ON CONFLICT (${conflictCols}) DO NOTHING`;
          } else {
            const setClause = cols
              .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`)
              .join(", ");
            sql += ` ON CONFLICT (${conflictCols}) DO UPDATE SET ${setClause}`;
          }
        }
        if (this.wantReturning || this.mode === "single" || this.mode === "maybeSingle") {
          sql += ` RETURNING ${this.selectCols}`;
        }
      } else if (this.action === "update") {
        const row = (this.payload ?? {}) as Record<string, unknown>;
        const entries = Object.entries(row).filter(([, v]) => v !== undefined);
        if (entries.length === 0) {
          return { data: null, error: null, status: 200, statusText: "OK" };
        }
        const setParts: string[] = [];
        const updateParams: unknown[] = [];
        const addUpdParam = (v: unknown) => {
          updateParams.push(v);
          return `$${updateParams.length}`;
        };
        for (const [k, v] of entries) {
          setParts.push(`${quoteIdent(k)} = ${addUpdParam(v)}`);
        }
        const updWhere =
          this.filters.length > 0
            ? ` WHERE ${this.filters.map((f) => f.sql(addUpdParam)).join(" AND ")}`
            : "";
        params.length = 0;
        params.push(...updateParams);
        sql = `UPDATE ${this.qualifiedTable} SET ${setParts.join(", ")}${updWhere}`;
        if (this.wantReturning || this.mode === "single" || this.mode === "maybeSingle") {
          sql += ` RETURNING ${this.selectCols}`;
        }
      } else if (this.action === "delete") {
        sql = `DELETE FROM ${this.qualifiedTable}${whereSql}`;
        if (this.wantReturning || this.mode === "single" || this.mode === "maybeSingle") {
          sql += ` RETURNING ${this.selectCols}`;
        }
      }

      const res = await this.runTx((client) => client.query(sql, params), this.signal);
      return this.formatResult(res.rows, totalCount);
    } catch (err) {
      return { data: null, error: toDbError(err), status: 500 };
    }
  }

  private formatResult(rows: any[], count: number | null): DbResult<any> {
    if (this.mode === "single") {
      if (rows.length === 0) {
        return {
          data: null,
          error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116", status: 406 },
          status: 406,
        };
      }
      return { data: rows[0], error: null, count, status: 200, statusText: "OK" };
    }
    if (this.mode === "maybeSingle") {
      return { data: rows[0] ?? null, error: null, count, status: 200, statusText: "OK" };
    }
    if (this.mode === "csv") {
      if (rows.length === 0) return { data: "", error: null, status: 200, statusText: "OK" };
      const headers = Object.keys(rows[0]);
      const escape = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const lines = [
        headers.join(","),
        ...rows.map((r) => headers.map((h) => escape(r[h])).join(",")),
      ];
      return { data: lines.join("\n"), error: null, status: 200, statusText: "OK" };
    }
    return { data: rows, error: null, count, status: 200, statusText: "OK" };
  }
}

/** RPC arguments that are `jsonb` in the database and may carry a list; every other list (uuid[], text[]) stays a PostgreSQL array. */
const JSON_ARGS = new Set(["p_hours", "p_services", "p_items"]);

/** Functions that return ONE row of a table type: the caller gets the object, not a list with one object. Checked against the catalogue in tests/db. */
export const SINGLE_ROW_RPCS: ReadonlySet<string> = new Set(["change_business_slug", "create_business", "publish_business"]);

/** node-postgres turns a JS array into a PostgreSQL array literal, which is not valid JSON for a `jsonb` argument. */
function toArg(name: string, v: unknown): unknown {
  const isJsonList = Array.isArray(v) && (JSON_ARGS.has(name) || v.some((x) => x !== null && typeof x === "object"));
  return isJsonList ? JSON.stringify(v) : v;
}

class PgRpcQueryBuilder<T = any> implements DbQueryBuilder<T> {
  private readonly schemaName: string;
  private readonly fnName: string;
  private readonly args: Record<string, unknown>;
  private readonly runTx: PgTxRunner;
  private signal?: AbortSignal;
  private mode: "default" | "single" | "maybeSingle" = "default";

  constructor(schemaName: string, fnName: string, args: Record<string, unknown> = {}, runTx: PgTxRunner) {
    this.schemaName = schemaName;
    this.fnName = fnName;
    this.args = args;
    this.runTx = runTx;
  }

  select(): DbQueryBuilder<any[]> { return this as any; }
  insert(): DbQueryBuilder<any[]> { return this as any; }
  update(): DbQueryBuilder<any[]> { return this as any; }
  upsert(): DbQueryBuilder<any[]> { return this as any; }
  delete(): DbQueryBuilder<any[]> { return this as any; }
  eq(): DbQueryBuilder<T> { return this; }
  neq(): DbQueryBuilder<T> { return this; }
  gt(): DbQueryBuilder<T> { return this; }
  gte(): DbQueryBuilder<T> { return this; }
  lt(): DbQueryBuilder<T> { return this; }
  lte(): DbQueryBuilder<T> { return this; }
  like(): DbQueryBuilder<T> { return this; }
  ilike(): DbQueryBuilder<T> { return this; }
  is(): DbQueryBuilder<T> { return this; }
  in(): DbQueryBuilder<T> { return this; }
  contains(): DbQueryBuilder<T> { return this; }
  containedBy(): DbQueryBuilder<T> { return this; }
  overlaps(): DbQueryBuilder<T> { return this; }
  not(): DbQueryBuilder<T> { return this; }
  or(): DbQueryBuilder<T> { return this; }
  filter(): DbQueryBuilder<T> { return this; }
  match(): DbQueryBuilder<T> { return this; }
  order(): DbQueryBuilder<T> { return this; }
  limit(): DbQueryBuilder<T> { return this; }
  range(): DbQueryBuilder<T> { return this; }
  returns<R = any>(): DbQueryBuilder<R> { return this as unknown as DbQueryBuilder<R>; }

  abortSignal(signal: AbortSignal): DbQueryBuilder<T> {
    this.signal = signal;
    return this;
  }

  async single(): Promise<DbResult<any>> {
    this.mode = "single";
    return this.execute();
  }

  async maybeSingle(): Promise<DbResult<any>> {
    this.mode = "maybeSingle";
    return this.execute();
  }

  async csv(): Promise<DbResult<string>> {
    const res = await this.execute();
    return { ...res, data: typeof res.data === "string" ? res.data : JSON.stringify(res.data ?? "") };
  }

  then<TResult1 = DbResult<T | null>, TResult2 = never>(
    onfulfilled?: ((value: DbResult<T | null>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return (this.execute() as Promise<DbResult<T | null>>).then(onfulfilled, onrejected);
  }

  private async execute(): Promise<DbResult<any>> {
    try {
      const entries = Object.entries(this.args).filter(([, v]) => v !== undefined);
      const values: unknown[] = [];
      const namedArgs = entries.map(([k, v]) => {
        values.push(toArg(k, v));
        return `${quoteIdent(k)} => $${values.length}`;
      });
      const sql = `SELECT * FROM ${quoteIdent(this.schemaName)}.${quoteIdent(this.fnName)}(${namedArgs.join(", ")})`;
      const res = await this.runTx((client) => client.query(sql, values), this.signal);
      const rows = res.rows;
      if (this.mode === "single") {
        if (rows.length === 0) {
          return { data: null, error: { message: "No rows returned", code: "PGRST116", status: 406 }, status: 406 };
        }
        return { data: unwrapScalar(rows[0], this.fnName), error: null, status: 200 };
      }
      if (this.mode === "maybeSingle") {
        return { data: rows.length > 0 ? unwrapScalar(rows[0], this.fnName) : null, error: null, status: 200 };
      }
      if (rows.length === 1 && Object.keys(rows[0]).length === 1 && this.fnName in rows[0]) {
        return { data: rows[0][this.fnName], error: null, status: 200 };
      }
      if (SINGLE_ROW_RPCS.has(this.fnName)) return { data: rows[0] ?? null, error: null, status: 200 };
      return { data: rows, error: null, status: 200 };
    } catch (err) {
      return { data: null, error: toDbError(err), status: 500 };
    }
  }
}

function unwrapScalar(row: Record<string, any>, fnName: string): any {
  const keys = Object.keys(row);
  if (keys.length === 1 && keys[0] === fnName) {
    return row[fnName];
  }
  return row;
}

function storageUnsupported(method: string): never {
  throw unsupportedError(`storage.${method}`);
}

export interface CreatePgClientOptions {
  session?: PgSessionContext | null;
  auth?: DbClient["auth"];
  pool?: Pool;
}

function defaultUnauthenticatedAuth(): DbClient["auth"] {
  const err = (msg: string) => ({ data: null, error: { message: msg, code: "not_authenticated" } });
  return {
    getUser: async () => ({ data: { user: null }, error: null }),
    getClaims: async () => ({ data: { claims: null }, error: null }),
    getSession: async () => ({ data: { session: null }, error: null }),
    signInWithPassword: async () => err("Use Firebase client SDK for sign-in"),
    signInWithOtp: async () => err("OTP sign-in is not enabled"),
    signUp: async () => err("Use Firebase client SDK for sign-up"),
    signOut: async () => ({ error: null }),
    verifyOtp: async () => err("Use Firebase action links for email verification"),
    resetPasswordForEmail: async () => err("Use Firebase client SDK for password reset"),
    updateUser: async () => err("Not authenticated"),
    exchangeCodeForSession: async () => err("Use /api/auth/session"),
    refreshSession: async () => ({ data: { session: null }, error: { message: "Not authenticated" } }),
    resend: async () => err("Use Firebase client SDK to resend verification"),
    mfa: {
      listFactors: async () => ({ data: { all: [], totp: [], phone: [] }, error: null }),
      enroll: async () => err("Use Firebase client SDK for TOTP enrollment"),
      challenge: async () => err("Use Firebase client SDK for TOTP challenge"),
      verify: async () => err("Use Firebase client SDK for TOTP verification"),
      challengeAndVerify: async () => err("Use Firebase client SDK for TOTP challenge/verify"),
      unenroll: async () => err("Not authenticated"),
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: null, nextLevel: null }, error: null }),
    },
    admin: {
      createUser: async () => err("Admin auth requires service client"),
      deleteUser: async () => err("Admin auth requires service client"),
      getUserById: async () => err("Admin auth requires service client"),
      listUsers: async () => ({ data: { users: [] }, error: { message: "Admin auth requires service client", code: "not_authenticated" } }),
      updateUserById: async () => err("Admin auth requires service client"),
      generateLink: async () => err("Admin auth requires service client"),
    },
  };
}

export function createPgClient(schema = "public", options?: CreatePgClientOptions): DbClient {
  // Validate configuration eagerly so misconfigured callers fail closed immediately.
  const pool = options?.pool ?? getPgPool();
  const session = options?.session ?? null;
  const runTx: PgTxRunner = (work, signal) => runInPgTransaction(pool, session, work, signal);
  const auth = options?.auth ?? defaultUnauthenticatedAuth();

  return {
    from: (relation: string) => new PgTableQueryBuilder(schema, relation, runTx),
    schema: (nextSchema: string) => createPgClient(nextSchema, { session, auth, pool }),
    rpc: (fn: string, params?: Record<string, any>) => new PgRpcQueryBuilder(schema, fn, params ?? {}, runTx),
    auth,
    storage: {
      from: (bucket: string) =>
        new Proxy({} as Record<string, (...args: any[]) => Promise<DbResult<any>>>, {
          get(_target, prop) {
            return async () => storageUnsupported(`${bucket}.${String(prop)}`);
          },
        }),
    },
  };
}

/**
 * Creates a database client backed by the dedicated `tori_service` connection pool.
 * Must ONLY be used by server-side admin, cron, webhook, and public-RPC system paths.
 */
export function createServicePgClient(
  schema = "public",
  options?: { auth?: DbClient["auth"] },
): DbClient {
  const pool = getServicePgPool();
  return createPgClient(schema, {
    pool,
    session: null,
    auth: options?.auth,
  });
}
