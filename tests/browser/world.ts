import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { Pool } from "pg";
import { crooked } from "./layout";

const u = new URL(process.env.TEST_DATABASE_ADMIN_URL!);
u.pathname = "/tori_test_browser";
const pool = new Pool({ connectionString: u.href, max: 3, allowExitOnIdle: true });
export const sql = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[];

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
function cookieFor(uid: string) {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ iss: "https://session.firebase.google.com/tori-local", aud: "tori-local", sub: uid, user_id: uid, uid, email: `${uid}@example.com`, email_verified: true, auth_time: now, iat: now - 5, exp: now + 86_400, firebase: { tenant: "tori-local", sign_in_provider: "password", identities: {} } })}.`;
}

export interface Shop {
  id: string;
  slug: string;
  uid: string;
  userId: string;
  serviceId: string;
  resourceId: string;
}

/** A published business open every day, with its owner signed in on this browser. */
export async function shop(context: BrowserContext, opts: { name?: string; ageDays?: number; admin?: boolean } = {}): Promise<Shop> {
  const uid = `u${randomUUID().replace(/-/g, "")}`;
  const userId = randomUUID();
  const id = randomUUID();
  const slug = `shop-${id.slice(0, 8)}`;
  await sql("insert into public.app_users (id, tenant_id, firebase_uid, email, email_confirmed_at) values ($1,'tori-local',$2,$3,now())", [userId, uid, `${uid}@example.com`]);
  await sql("insert into public.profiles (id) values ($1) on conflict do nothing", [userId]);
  await sql("insert into public.businesses (id, name, slug, kind, timezone, created_by, phone, published_at, created_at) values ($1,$2,$3,'barber','Asia/Jerusalem',$4,'+972501112233', now(), now() - make_interval(days => $5))", [id, opts.name ?? "סטודיו נועה", slug, userId, opts.ageDays ?? 30]);
  await sql("insert into public.business_members (business_id, user_id, role) values ($1,$2,'owner') on conflict do nothing", [id, userId]);
  const [r] = await sql<{ id: string }>("select id from public.resources where business_id=$1 limit 1", [id]);
  const resourceId = r?.id ?? (await sql<{ id: string }>("insert into public.resources (business_id, name) values ($1,'נועה') returning id", [id]))[0].id;
  const [s] = await sql<{ id: string }>("insert into public.services (business_id, name, duration_minutes, price_cents, active) values ($1,'טיפול פנים',60,25000,true) returning id", [id]);
  await sql("insert into public.availability_rules (business_id, resource_id, weekday, start_minute, end_minute) select $1,$2,d,540,1080 from generate_series(0,6) d", [id, resourceId]);
  await sql("insert into public.service_staff (business_id, service_id, resource_id) values ($1,$2,$3) on conflict do nothing", [id, s.id, resourceId]);
  if (opts.admin) await sql("insert into public.platform_admins (user_id) values ($1) on conflict do nothing", [userId]);
  await context.addCookies([{ name: "tori_session", value: cookieFor(uid), domain: "localhost", path: "/", httpOnly: true, secure: true, sameSite: "Lax" }]);
  return { id, slug, uid, userId, serviceId: s.id, resourceId };
}

export async function visit(s: Shop, name: string, startsAt: Date, status = "confirmed") {
  const phone = `+97250${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
  const [c] = await sql<{ id: string }>("insert into public.customers (business_id, full_name, phone) values ($1,$2,$3) returning id", [s.id, name, phone]);
  const [a] = await sql<{ id: string }>(
    `insert into public.appointments (business_id, resource_id, service_id, customer_id, reference, status, starts_at, ends_at, blocked_until, service_snapshot, price_cents, source)
     values ($1,$2,$3,$4,$5,$6,$7::timestamptz,$7::timestamptz + interval '60 min',$7::timestamptz + interval '60 min',$8,25000,'manual') returning id`,
    [s.id, s.resourceId, s.serviceId, c.id, randomUUID().slice(0, 8).toUpperCase(), status, startsAt.toISOString(), JSON.stringify({ name: "טיפול פנים", durationMinutes: 60 })],
  );
  return { id: a.id, customerId: c.id };
}

/** A moment today in Israel, HH:MM. */
export const todayAt = (hhmm: string) => {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date());
  const off = new Intl.DateTimeFormat("en", { timeZone: "Asia/Jerusalem", timeZoneName: "longOffset" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")!.value.slice(3);
  return new Date(`${d}T${hhmm}:00${off}`);
};

/** Nothing sticks out sideways, no text is cut, and the page passes the automated WCAG 2.2 AA rules. */
export async function fits(page: Page, where: string) {
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${where}: sideways scroll`).toBeLessThanOrEqual(0);
  const bad = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((e) => !e.closest(".sr-only, [aria-hidden=true], nextjs-portal") && (e.textContent ?? "").trim() && e.getClientRects().length)
      .filter((e) => {
        const r = e.getBoundingClientRect();
        const cs = getComputedStyle(e);
        return r.left < -1 || r.right > w + 1 || (e.scrollWidth > e.clientWidth + 1 && (["auto", "scroll"].includes(cs.overflowX) || cs.textOverflow === "ellipsis"));
      })
      .slice(0, 5)
      .map((e) => `${e.tagName}.${String(e.className).slice(0, 60)}: "${(e.textContent ?? "").trim().slice(0, 40)}"`);
  });
  expect(bad, `${where}: cut off or needs sideways scrolling`).toEqual([]);
  expect(await crooked(page), `${where}: direction and symmetry`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`), `${where}: axe`).toEqual([]);
}
export const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/browser/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
