import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// The release pipeline changes the live database with scripts/db/migrate-live.sh. Here it runs on a database as the live one was before stage 17:
// filled by hand, without a ledger.
const admin = process.env.TEST_DATABASE_ADMIN_URL!;
const url = Object.assign(new URL(admin), { pathname: "/tori_test_ledger" }).href;
const sql = (q: string) => execFileSync("psql", [url, "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).trim();
const run = (mode: string, dir?: string, db = url) => {
  const r = spawnSync("scripts/db/migrate-live.sh", [mode], { encoding: "utf8", env: { ...process.env, DB_URL: db, ...(dir ? { MIGRATIONS_DIR: dir } : {}) } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr };
};
const NEW = ["20261222000000_merchant_payments.sql", "20261222010000_subscription_charges.sql", "20261222020000_report_payments.sql", "20261222030000_rls_once_per_query_again.sql"];
const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), "mig-"));
  for (const f of readdirSync("db/migrations")) copyFileSync(join("db/migrations", f), join(dir, f));
  return dir;
};

describe("migrations of the live database", () => {
  beforeAll(() => {
    execFileSync("scripts/db/local-postgres.sh", [admin, "tori_test_ledger"], { env: { ...process.env, MIGRATE_UNTIL: "20261217000000_firebase_auth_and_rls.sql" } });
  });

  it("a database it does not recognise is refused and left alone", () => {
    const empty = Object.assign(new URL(admin), { pathname: "/postgres" }).href;
    expect(run("apply", undefined, empty)).toMatchObject({ code: 3, err: expect.stringContaining("nothing was changed") });
  });

  it("plan names exactly what is missing and changes nothing", () => {
    const r = run("plan");
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n").slice(0, 4)).toEqual(NEW);
    expect(sql("select to_regclass('private.schema_migrations') is null and to_regclass('public.payment_connections') is null")).toBe("t");
  });

  it("apply brings it up to date, keeps the data, and the second run does nothing", () => {
    sql("insert into public.app_users (tenant_id, firebase_uid, email) values ('t','keep-me','keep@example.com')");
    const first = run("apply");
    expect(first.code, first.err).toBe(0);
    expect(first.out.match(/^applying /gm)!.length).toBeGreaterThanOrEqual(4);
    expect(sql("select count(*) from public.app_users where firebase_uid = 'keep-me'")).toBe("1");
    expect(sql("select count(*) from private.lint_violations()")).toBe("0");
    expect(sql(`select string_agg(filename, ',' order by filename) from private.schema_migrations where not baseline`).split(",").slice(0, 4)).toEqual(NEW);
    expect(run("apply")).toMatchObject({ code: 0, out: "migrations are up to date" });
    expect(run("plan").out).toBe("");
  });

  it("the application's roles cannot read or change the ledger", () => {
    for (const role of ["tori_app", "tori_service"]) expect(sql(`select has_table_privilege('${role}', 'private.schema_migrations', 'select,insert,update,delete')`)).toBe("f");
  });

  it("a file that fails half way leaves nothing behind, not even its ledger row", () => {
    const dir = copy();
    writeFileSync(join(dir, "20991231000000_broken.sql"), "create table public.half_done (id int); select 1/0;");
    expect(run("apply", dir).code).not.toBe(0);
    expect(sql("select to_regclass('public.half_done') is null")).toBe("t");
    expect(sql("select count(*) from private.schema_migrations where filename like '2099%'")).toBe("0");
  });

  it("an applied file that was edited later stops the release", () => {
    const dir = copy();
    appendFileSync(join(dir, NEW[0]), "\n-- edited");
    expect(run("plan", dir)).toMatchObject({ code: 4, err: expect.stringContaining("was changed after it was applied") });
  });

  it("migrations applied by hand before the ledger existed are recognised, not applied twice", () => {
    sql("drop table private.schema_migrations");
    expect(run("plan").out).toBe("");
    expect(run("apply")).toMatchObject({ code: 0, out: "migrations are up to date" });
  });
});
