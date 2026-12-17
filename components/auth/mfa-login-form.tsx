"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  getMultiFactorResolver,
  signInWithEmailAndPassword,
  type MultiFactorError,
  type MultiFactorResolver,
} from "firebase/auth";
import { checkMfaAttemptRateLimitAction } from "@/app/auth/mfa-actions";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { FormField } from "@/components/patterns/form-field";
import { PasswordInput } from "@/components/patterns/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorKey } from "@/lib/auth/errors";
import { createServerSessionFromUser, resolveTotpSignIn } from "@/lib/auth/totp-client";
import { getFirebaseClientAuth } from "@/lib/firebase/client";

export function MfaLoginForm({ email = "" }: { email?: string }) {
  const t = useTranslations("auth.mfa");
  const ta = useTranslations("auth");
  const router = useRouter();
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleReauth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const auth = getFirebaseClientAuth();
      const cred = await signInWithEmailAndPassword(auth, email, password);
      const sessionRes = await createServerSessionFromUser(cred.user);
      if (!sessionRes.ok) {
        setError(ta(`errors.${sessionRes.errorKey ?? "generic"}`));
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      const errCode = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
      if (errCode === "auth/multi-factor-auth-required") {
        setResolver(getMultiFactorResolver(getFirebaseClientAuth(), err as MultiFactorError));
        setPassword("");
      } else {
        setError(ta(`errors.${authErrorKey(err)}`));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!resolver) return;
    setBusy(true);
    setError(null);
    try {
      const rate = await checkMfaAttemptRateLimitAction();
      if (!rate.ok) {
        setError(ta("errors.over_request_rate_limit"));
        return;
      }
      const user = await resolveTotpSignIn(resolver, code);
      const sessionRes = await createServerSessionFromUser(user);
      if (!sessionRes.ok) {
        setError(t("invalid"));
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError(t("invalid"));
    } finally {
      setBusy(false);
    }
  }

  if (!resolver) {
    return (
      <AuthCard title={t("title")} description={t("reauthPrompt")}>
        <form method="post" noValidate className="grid gap-5" onSubmit={handleReauth}>
          <FormError message={error} />
          <FormField label={t("reauthPassword")}>
            {(a) => (
              <PasswordInput
                {...a}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </FormField>
          <Button type="submit" size="lg" className="w-full" disabled={busy || password.length === 0}>
            {busy ? t("submitting") : t("reauthSubmit")}
          </Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t("title")} description={t("description")}>
      <form method="post" noValidate className="grid gap-5" onSubmit={handleVerifyCode}>
        <FormError message={error} />
        <FormField label={t("code")}>
          {(a) => (
            <Input
              {...a}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </FormField>
        <Button type="submit" size="lg" className="w-full" disabled={busy || code.length !== 6}>
          {busy ? t("submitting") : t("submit")}
        </Button>
      </form>
    </AuthCard>
  );
}
