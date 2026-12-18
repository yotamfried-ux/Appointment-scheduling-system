// Manual security check against a LOCAL throw-away Cloud SQL/PostgreSQL copy.
// Verifies PostgreSQL RLS isolation under `tori_app` with `app.current_user_id` GUCs.
import { login, check, createPgPool, results } from "./lib.mjs";

const A = await login("owner-a");
const B = await login("owner-b");
const pool = createPgPool();

async function queryAsUser(userId, sql, params = []) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT set_config('app.current_user_id', $1, true), set_config('app.current_jwt', $2, true)",
      [userId ?? "", userId ? JSON.stringify({ sub: userId, aal: "aal1" }) : ""],
    );
    const res = await client.query(sql, params);
    await client.query("COMMIT");
    return { ok: true, rows: res.rows };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return { ok: false, error: err instanceof Error ? err.message : String(err), rows: [] };
  } finally {
    client.release();
  }
}

try {
  const bizB = await queryAsUser(B.user.id, "SELECT id, slug, name FROM public.businesses");
  const bId = bizB.rows[0]?.id;
  check("B can read own business under RLS (control)", !!bId, JSON.stringify(bizB.rows).slice(0, 80));

  const tables = [
    "businesses",
    "appointments",
    "customers",
    "services",
    "subscriptions",
    "audit_log",
    "business_members",
    "waitlist_entries",
    "platform_admins",
    "profiles",
  ];

  for (const t of tables) {
    const anonRes = await queryAsUser("", `SELECT * FROM public.${t} LIMIT 5`);
    check(`unauthenticated tori_app cannot read ${t}`, !anonRes.ok || anonRes.rows.length === 0, `rows=${anonRes.rows.length}`);
  }

  const ab = await queryAsUser(A.user.id, "SELECT * FROM public.businesses WHERE id = $1", [bId]);
  check("owner A cannot read B's business row", ab.rows.length === 0, `rows=${ab.rows.length}`);

  const adm = await queryAsUser(A.user.id, "SELECT * FROM public.platform_admins");
  check("normal owner A cannot read platform_admins", adm.rows.length === 0, `rows=${adm.rows.length}`);

  const ins = await queryAsUser(
    A.user.id,
    "INSERT INTO public.services (business_id, name, duration_minutes, price_cents, currency) VALUES ($1, 'tamper', 30, 0, 'ILS')",
    [bId],
  );
  check("owner A cannot INSERT into B's services", !ins.ok, ins.error ?? "unexpected success");
} finally {
  await pool.end();
}

process.exit(results.every((r) => r.ok) ? 0 : 1);
