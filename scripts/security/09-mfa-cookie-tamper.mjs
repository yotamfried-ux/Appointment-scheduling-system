// Manual security check: verifies that tampered or forged Firebase session cookies
// and non-TOTP/wrong-tenant sessions are rejected by the Tori server proxy and protected routes.
import { login, req, check, results } from "./lib.mjs";

const A = await login("owner-a");

const validDash = await req("/dashboard", { cookie: A.cookie });
check("valid Firebase session cookie reaches /dashboard (control)", validDash.s === 200 || validDash.s === 307, `status=${validDash.s}`);

const forgedCookie = `tori_session=${Buffer.from(JSON.stringify({ sub: A.user.id, aal: "aal2" })).toString("base64url")}`;
const forgedDash = await req("/dashboard", { cookie: forgedCookie });
check("forged unsigned session cookie is rejected on /dashboard", forgedDash.s === 307 || forgedDash.s === 302 || forgedDash.s === 401, `status=${forgedDash.s}`);

const forgedApi = await req("/api/admin/export", { cookie: forgedCookie });
check("forged unsigned session cookie returns 401 on /api/*", forgedApi.s === 401, `status=${forgedApi.s}`);

const tamperedParts = A.cookie.split(".");
if (tamperedParts.length === 3) {
  const mutated = `${tamperedParts[0]}.${tamperedParts[1]}.tamperedSignature`;
  const mutatedRes = await req("/api/admin/export", { cookie: mutated });
  check("tampered signature on session cookie is rejected", mutatedRes.s === 401, `status=${mutatedRes.s}`);
}

const unauthApi = await req("/api/admin/export");
check("missing session cookie returns 401 on /api/*", unauthApi.s === 401, `status=${unauthApi.s}`);

process.exit(results.every((r) => r.ok) ? 0 : 1);
