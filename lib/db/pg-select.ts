// Select lists and filters in the PostgREST dialect the services were written in, compiled to plain SQL.
// Joined tables become correlated sub-selects, so Row Level Security of the joined table applies exactly as in a direct read.
// Anything not understood is an ERROR: dropping it silently once emptied every customer name in the owner's agenda.
const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function quoteIdent(name: string): string {
  if (!IDENT_RE.test(name)) throw new Error(`Invalid SQL identifier: ${name}`);
  return `"${name}"`;
}

export function quoteColumnRef(col: string): string {
  const trimmed = col.trim();
  if (trimmed === "*") return "*";
  return trimmed.split(".").map((p) => (p === "*" ? "*" : quoteIdent(p))).join(".");
}

/** parent table -> joined table -> how they connect. `one`: the parent holds the key. `many`: the child points back. */
const RELATIONS: Record<string, Record<string, { kind: "one" | "many"; column: string }>> = {
  appointments: { customers: { kind: "one", column: "customer_id" }, services: { kind: "one", column: "service_id" }, resources: { kind: "one", column: "resource_id" }, appointment_payments: { kind: "many", column: "appointment_id" } },
  business_members: { businesses: { kind: "one", column: "business_id" } },
  notification_log: { appointments: { kind: "one", column: "appointment_id" }, waitlist_offers: { kind: "one", column: "offer_id" } },
  waitlist_offers: { waitlist_entries: { kind: "one", column: "entry_id" } },
  waitlist_entries: { customers: { kind: "one", column: "customer_id" }, services: { kind: "one", column: "service_id" }, waitlist_offers: { kind: "many", column: "entry_id" } },
};

/** Splits on commas that are not inside parentheses. */
export function splitTopLevel(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") {
      if (--depth < 0) throw new Error(`Unbalanced parentheses: ${text}`);
    } else if (i === text.length || (c === "," && depth === 0)) {
      const part = text.slice(from, i).trim();
      if (part) out.push(part);
      from = i + 1;
    }
  }
  if (depth !== 0) throw new Error(`Unbalanced parentheses: ${text}`);
  return out;
}

const relation = (parent: string, child: string) => {
  const r = RELATIONS[parent]?.[child];
  if (!r) throw new Error(`Unknown relation in select: ${parent} -> ${child}`);
  return r;
};

/** `parentRef` is how the enclosing query names the parent row (quoted). */
export function compileSelect(table: string, columns: string | undefined, schema: string, parentRef: string, depth = 0): { list: string; required: string[] } {
  if (!columns?.trim()) return { list: "*", required: [] };
  const required: string[] = [];
  const list = splitTopLevel(columns).map((part) => {
    const embed = /^(?:([a-zA-Z_]\w*)\s*:\s*)?([a-zA-Z_]\w*)(!inner)?\s*\(([\s\S]*)\)$/.exec(part);
    if (embed) {
      const [, alias, child, inner, cols] = embed;
      const rel = relation(table, child);
      const ref = quoteIdent(`j${depth}_${child}`);
      const nested = compileSelect(child, cols, schema, ref, depth + 1);
      const on = [rel.kind === "one" ? `${ref}."id" = ${parentRef}.${quoteIdent(rel.column)}` : `${ref}.${quoteIdent(rel.column)} = ${parentRef}."id"`, ...nested.required].join(" AND ");
      const from = `FROM ${quoteIdent(schema)}.${quoteIdent(child)} ${ref} WHERE ${on}`;
      if (inner) required.push(`EXISTS (SELECT 1 ${from})`);
      const name = quoteIdent(alias ?? child);
      return rel.kind === "one"
        ? `(SELECT to_jsonb(x) FROM (SELECT ${nested.list} ${from}) x) AS ${name}`
        : `(SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) FROM (SELECT ${nested.list} ${from}) x) AS ${name}`;
    }
    if (part === "*") return depth === 0 ? "*" : `${parentRef}.*`;
    const alias = /^([a-zA-Z_]\w*)\s*:\s*([a-zA-Z_]\w*)$/.exec(part);
    // qualified, so a column of the joined row can never be mistaken for one of an enclosing query
    const col = (c: string) => (c.includes(".") || depth === 0 ? quoteColumnRef(c) : `${parentRef}.${quoteIdent(c)}`);
    return alias ? `${col(alias[2])} AS ${quoteIdent(alias[1])}` : col(part);
  });
  return { list: list.join(", "), required };
}

/** `created_at` or, for a joined row, `businesses(created_at)`. */
export function compileOrder(table: string, col: string, schema: string, parentRef: string): string {
  const joined = /^([a-zA-Z_]\w*)\(([a-zA-Z_]\w*)\)$/.exec(col.trim());
  if (!joined) return quoteColumnRef(col);
  const rel = relation(table, joined[1]);
  if (rel.kind !== "one") throw new Error(`Cannot order by a to-many relation: ${col}`);
  return `(SELECT o.${quoteIdent(joined[2])} FROM ${quoteIdent(schema)}.${quoteIdent(joined[1])} o WHERE o."id" = ${parentRef}.${quoteIdent(rel.column)})`;
}

const OPS: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "LIKE", ilike: "ILIKE" };

/** `a.eq.1,and(b.gt.2,c.is.null)`: conditions joined with OR, with nested and()/or() groups. */
export function parseLogic(expr: string, addParam: (v: unknown) => string, joiner: "OR" | "AND" = "OR"): string {
  const parts = splitTopLevel(expr).map((b) => {
    const group = /^(and|or)\(([\s\S]*)\)$/.exec(b);
    if (group) return parseLogic(group[2], addParam, group[1] === "and" ? "AND" : "OR");
    const [col, op, ...rest] = b.split(".");
    if (!rest.length) throw new Error(`Unsupported .or() filter clause: ${b}`);
    const value = rest.join(".");
    const q = quoteColumnRef(col);
    if (op === "is") {
      const v = value.toLowerCase();
      if (v === "null" || v === "true" || v === "false") return `${q} IS ${v.toUpperCase()}`;
      return `${q} IS NOT DISTINCT FROM ${addParam(value)}`;
    }
    if (!OPS[op]) throw new Error(`Unsupported .or() operator: ${op}`);
    return `${q} ${OPS[op]} ${addParam(value)}`;
  });
  if (!parts.length) throw new Error("Empty .or() filter");
  return `(${parts.join(` ${joiner} `)})`;
}
