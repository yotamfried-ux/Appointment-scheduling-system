/* eslint-disable @typescript-eslint/no-explicit-any */
import "server-only";
import { Pool, type QueryResult } from "pg";
import {
  notMigratedError,
  type DbError,
  type DbQueryBuilder,
  type DbResult,
  type SupabaseClient,
} from "@/lib/db-stub";

const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function quoteIdent(name: string): string {
  if (!IDENT_RE.test(name)) {
    throw new Error(`Invalid SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

function quoteColumnRef(col: string): string {
  const trimmed = col.trim();
  if (trimmed === "*") return "*";
  return trimmed
    .split(".")
    .map((part) => (part === "*" ? "*" : quoteIdent(part)))
    .join(".");
}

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

const pools = new Map<string, Pool>();

export function getPgPool(): Pool {
  const connectionString = getDatabaseUrl();
  if (!connectionString) {
    throw new Error("system-db is not configured");
  }
  let pool = pools.get(connectionString);
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    pools.set(connectionString, pool);
  }
  return pool;
}

export async function pgQuery<T extends Record<string, any> = Record<string, any>>(
  text: string,
  values?: unknown[],
  signal?: AbortSignal,
): Promise<QueryResult<T>> {
  const pool = getPgPool();
  if (!signal) {
    return pool.query<T>(text, values);
  }
  if (signal.aborted) {
    throw Object.assign(new Error("database unavailable"), {
      name: "DbUnavailableError",
      code: "DB_UNAVAILABLE",
    });
  }
  return new Promise<QueryResult<T>>((resolve, reject) => {
    const onAbort = () =>
      reject(
        Object.assign(new Error("database unavailable"), {
          name: "DbUnavailableError",
          code: "DB_UNAVAILABLE",
        }),
      );
    signal.addEventListener("abort", onAbort, { once: true });
    pool
      .query<T>(text, values)
      .then((res) => {
        signal.removeEventListener("abort", onAbort);
        resolve(res);
      })
      .catch((err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      });
  });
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

function parseSelectList(columns?: string): string {
  if (!columns || columns.trim() === "" || columns.trim() === "*") {
    return "*";
  }
  // Support basic comma-separated column names (ignoring nested PostgREST join expressions)
  const parts = columns
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !p.includes("(") && !p.includes(")"));
  if (parts.length === 0) return "*";
  return parts
    .map((part) => {
      const aliasMatch = part.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*)$/);
      if (aliasMatch) {
        return `${quoteIdent(aliasMatch[2])} AS ${quoteIdent(aliasMatch[1])}`;
      }
      return quoteColumnRef(part);
    })
    .join(", ");
}

function parseOrExpression(expr: string, addParam: (v: unknown) => string): string {
  const branches = expr
    .split(",")
    .map((b) => b.trim())
    .filter(Boolean);
  const sqlBranches = branches.map((b) => {
    const parts = b.split(".");
    if (parts.length < 3) {
      throw new Error(`Unsupported .or() filter clause: ${b}`);
    }
    const [col, op, ...rest] = parts;
    const rawVal = rest.join(".");
    const qCol = quoteColumnRef(col);
    switch (op) {
      case "eq":
        return `${qCol} = ${addParam(rawVal)}`;
      case "neq":
        return `${qCol} <> ${addParam(rawVal)}`;
      case "gt":
        return `${qCol} > ${addParam(rawVal)}`;
      case "gte":
        return `${qCol} >= ${addParam(rawVal)}`;
      case "lt":
        return `${qCol} < ${addParam(rawVal)}`;
      case "lte":
        return `${qCol} <= ${addParam(rawVal)}`;
      case "like":
        return `${qCol} LIKE ${addParam(rawVal)}`;
      case "ilike":
        return `${qCol} ILIKE ${addParam(rawVal)}`;
      case "is":
        if (rawVal.toLowerCase() === "null") return `${qCol} IS NULL`;
        if (rawVal.toLowerCase() === "true") return `${qCol} IS TRUE`;
        if (rawVal.toLowerCase() === "false") return `${qCol} IS FALSE`;
        return `${qCol} IS NOT DISTINCT FROM ${addParam(rawVal)}`;
      default:
        throw new Error(`Unsupported .or() operator: ${op}`);
    }
  });
  return `(${sqlBranches.join(" OR ")})`;
}

class PgTableQueryBuilder<T = any[]> implements DbQueryBuilder<T> {
  private readonly schemaName: string;
  private readonly relationName: string;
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
  private mode: "many" | "single" | "maybeSingle" | "csv" = "many";

  constructor(schemaName: string, relationName: string) {
    this.schemaName = schemaName;
    this.relationName = relationName;
  }

  private get qualifiedTable(): string {
    return `${quoteIdent(this.schemaName)}.${quoteIdent(this.relationName)}`;
  }

  select(columns = "*", options?: { count?: "exact" | "planned" | "estimated"; head?: boolean }): DbQueryBuilder<any[]> {
    this.selectCols = parseSelectList(columns);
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
    this.filters.push({ sql: (p) => parseOrExpression(expr, p) });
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
    this.orders.push(`${quoteColumnRef(col)} ${dir}${nulls}`);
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
      const whereSql =
        this.filters.length > 0
          ? ` WHERE ${this.filters.map((f) => f.sql(addParam)).join(" AND ")}`
          : "";

      let sql = "";
      let totalCount: number | null = null;

      if (this.action === "select") {
        if (this.wantCount) {
          const countRes = await pgQuery<{ c: string }>(
            `SELECT COUNT(*)::text AS c FROM ${this.qualifiedTable}${whereSql}`,
            params,
            this.signal,
          );
          totalCount = Number(countRes.rows[0]?.c ?? 0);
          if (this.headOnly) {
            return { data: null, error: null, count: totalCount, status: 200, statusText: "OK" };
          }
        }
        sql = `SELECT ${this.selectCols} FROM ${this.qualifiedTable}${whereSql}`;
        if (this.orders.length > 0) sql += ` ORDER BY ${this.orders.join(", ")}`;
        if (this.limitVal !== undefined) sql += ` LIMIT ${Math.floor(this.limitVal)}`;
        if (this.offsetVal !== undefined) sql += ` OFFSET ${Math.floor(this.offsetVal)}`;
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

      const res = await pgQuery(sql, params, this.signal);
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

class PgRpcQueryBuilder<T = any> implements DbQueryBuilder<T> {
  private readonly schemaName: string;
  private readonly fnName: string;
  private readonly args: Record<string, unknown>;
  private signal?: AbortSignal;
  private mode: "default" | "single" | "maybeSingle" = "default";

  constructor(schemaName: string, fnName: string, args: Record<string, unknown> = {}) {
    this.schemaName = schemaName;
    this.fnName = fnName;
    this.args = args;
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
        values.push(v);
        return `${quoteIdent(k)} => $${values.length}`;
      });
      const sql = `SELECT * FROM ${quoteIdent(this.schemaName)}.${quoteIdent(this.fnName)}(${namedArgs.join(", ")})`;
      const res = await pgQuery(sql, values, this.signal);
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

function authNotMigrated(method: string): never {
  throw notMigratedError(`auth.${method} (AUTH_DECISION: Supabase Auth provider pending)`);
}

function storageNotMigrated(method: string): never {
  throw notMigratedError(`storage.${method} (STORAGE_DECISION: storage provider pending)`);
}

export function createPgClient(schema = "public"): SupabaseClient {
  // Validate configuration eagerly so misconfigured callers fail closed immediately.
  getPgPool();

  const authStub: SupabaseClient["auth"] = {
    getUser: async () => authNotMigrated("getUser"),
    getClaims: async () => authNotMigrated("getClaims"),
    getSession: async () => authNotMigrated("getSession"),
    signInWithPassword: async () => authNotMigrated("signInWithPassword"),
    signInWithOtp: async () => authNotMigrated("signInWithOtp"),
    signUp: async () => authNotMigrated("signUp"),
    signOut: async () => authNotMigrated("signOut"),
    verifyOtp: async () => authNotMigrated("verifyOtp"),
    resetPasswordForEmail: async () => authNotMigrated("resetPasswordForEmail"),
    updateUser: async () => authNotMigrated("updateUser"),
    exchangeCodeForSession: async () => authNotMigrated("exchangeCodeForSession"),
    refreshSession: async () => authNotMigrated("refreshSession"),
    resend: async () => authNotMigrated("resend"),
    mfa: {
      listFactors: async () => authNotMigrated("mfa.listFactors"),
      enroll: async () => authNotMigrated("mfa.enroll"),
      challenge: async () => authNotMigrated("mfa.challenge"),
      verify: async () => authNotMigrated("mfa.verify"),
      challengeAndVerify: async () => authNotMigrated("mfa.challengeAndVerify"),
      unenroll: async () => authNotMigrated("mfa.unenroll"),
      getAuthenticatorAssuranceLevel: async () => authNotMigrated("mfa.getAuthenticatorAssuranceLevel"),
    },
    admin: {
      createUser: async () => authNotMigrated("admin.createUser"),
      deleteUser: async () => authNotMigrated("admin.deleteUser"),
      getUserById: async () => authNotMigrated("admin.getUserById"),
      listUsers: async () => authNotMigrated("admin.listUsers"),
      updateUserById: async () => authNotMigrated("admin.updateUserById"),
      generateLink: async () => authNotMigrated("admin.generateLink"),
    },
  };

  return {
    from: (relation: string) => new PgTableQueryBuilder(schema, relation),
    schema: (nextSchema: string) => createPgClient(nextSchema),
    rpc: (fn: string, params?: Record<string, any>) => new PgRpcQueryBuilder(schema, fn, params ?? {}),
    auth: authStub,
    storage: {
      from: (bucket: string) =>
        new Proxy({} as Record<string, (...args: any[]) => Promise<DbResult<any>>>, {
          get(_target, prop) {
            return async () => storageNotMigrated(`${bucket}.${String(prop)}`);
          },
        }),
    },
  };
}
