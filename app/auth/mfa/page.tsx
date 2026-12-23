import { redirect } from "next/navigation";
import { MfaLoginForm } from "@/components/auth/mfa-login-form";
import { createClient } from "@/lib/db/server";

export default async function Page() {
  const db = await createClient();
  const { data: claimsData } = await db.auth.getClaims();
  if (!claimsData?.claims) redirect("/auth/login");
  const { data: aal } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!(aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2")) {
    redirect("/dashboard");
  }
  const email = String(claimsData.claims.email ?? "");
  return <MfaLoginForm email={email} />;
}
