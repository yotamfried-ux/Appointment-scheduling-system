import { randomUUID } from "node:crypto";
import type { BrowserContext, Page } from "@playwright/test";
import { Pool } from "pg";
import { createPgClient, jsonLikeTypes } from "@/lib/db/pg-client";
import type { DbClient } from "@/lib/db/types";
import { ADMIN_DB, APP_DB, SERVICE_DB, TENANT } from "./stack";

// People for the browser tests: an account is a row in app_users plus a session cookie the Firebase stand-in (tests/browser/auth-stub.mjs) accepts.
// The database clients below are the application's own, on its own unprivileged roles, so row level security applies exactly as in production.
const pool = (connectionString: string) => new Pool({ connectionString, types: jsonLikeTypes, max: 3, allowExitOnIdle: true });
const appPool = pool(APP_DB);
const servicePool = pool(SERVICE_DB);
const adminPool = pool(ADMIN_DB);

export interface TestUser { id: string; uid: string; email: string }
/** The stand-in server has no memory: the address (and whether a second factor is enrolled) is written in the uid itself. */
export const uidFor = (email: string, factor = false) => `${factor ? "m" : "e"}${Buffer.from(email).toString("hex")}`;

export async function createUser(email: string, opts: { factor?: boolean } = {}): Promise<TestUser> {
  const uid = uidFor(email, opts.factor);
  const id = randomUUID();
  const r = await adminPool.query("insert into public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) values ($1,$2,$3,$4,now()) on conflict (tenant_id, firebase_uid) do update set email = excluded.email returning id", [id, TENANT, uid, email.toLowerCase()]);
  await adminPool.query("insert into public.profiles (id) values ($1) on conflict do nothing", [r.rows[0].id]);
  return { id: r.rows[0].id, uid, email };
}

export async function findUser(email: string): Promise<TestUser> {
  const r = await adminPool.query("select id, firebase_uid from public.app_users where email = $1", [email.toLowerCase()]);
  if (!r.rows[0]) throw new Error(`no test user ${email}`);
  return { id: r.rows[0].id, uid: r.rows[0].firebase_uid, email };
}

const claims = (u: TestUser, aal: string) => ({ sub: u.id, firebase_uid: u.uid, email: u.email, email_verified: true, tenant: TENANT, aal });
/** What someone holding this user's session can do to the database, and nothing more. */
export const clientOf = (u: TestUser): DbClient => createPgClient("public", { pool: appPool, session: { userId: u.id, jwt: claims(u, "aal1") } });
export const clientFor = async (email: string) => clientOf(await findUser(email));
export const visitorClient = (): DbClient => createPgClient("public", { pool: appPool, session: null });
export const serviceClient = (): DbClient => createPgClient("public", { pool: servicePool, session: null });

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
export async function signIn(context: BrowserContext, email: string, opts: { secondFactor?: boolean } = {}) {
  const { uid } = await findUser(email);
  const now = Math.floor(Date.now() / 1000);
  const token = `${b64({ alg: "none", typ: "JWT" })}.${b64({ iss: `https://session.firebase.google.com/${TENANT}`, aud: TENANT, sub: uid, user_id: uid, uid, email, email_verified: true, auth_time: now, iat: now - 5, exp: now + 86_400, firebase: { tenant: TENANT, sign_in_provider: "password", identities: {}, ...(opts.secondFactor ? { sign_in_second_factor: "totp" } : {}) } })}.`;
  await context.addCookies([{ name: "tori_session", value: token, domain: "localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" }]);
}

/** A new owner is greeted by the first-run tutorial, a dialog over the whole dashboard. It has its own tests (tests/browser/help.spec.ts); here it is closed when it opens. */
export async function skipTutorial(page: Page) {
  await page.addLocatorHandler(page.getByTestId("tutorial"), () => page.getByTestId("tutorial-skip").click());
}

/** A new, verified account, signed in on this browser. */
export async function newAccount(context: BrowserContext, email: string) {
  await createUser(email);
  await signIn(context, email);
}
