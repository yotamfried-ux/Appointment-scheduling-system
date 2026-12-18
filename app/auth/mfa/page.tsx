import { redirect } from "next/navigation";
import { MfaLoginForm } from "@/components/auth/mfa-login-form";
import { createClient } from "@/lib/supabase/server";

export default async function Page() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims) redirect("/auth/login");
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!(aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2")) {
    redirect("/dashboard");
  }
  const email = String(claimsData.claims.email ?? "");
  return <MfaLoginForm email={email} />;
}
