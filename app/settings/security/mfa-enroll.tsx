"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  type TotpSecret,
} from "firebase/auth";
import { unenrollTotpAction } from "@/app/auth/mfa-actions";
import { FormField } from "@/components/patterns/form-field";
import { PasswordInput } from "@/components/patterns/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorKey } from "@/lib/auth/errors";
import {
  completeTotpEnrollment,
  createServerSessionFromUser,
  startTotpEnrollment,
} from "@/lib/auth/totp-client";
import { getFirebaseClientAuth } from "@/lib/firebase/client";

export interface EnrolledFactorItem {
  id: string;
  friendlyName: string;
  createdAt?: string;
}

export function MfaEnroll({
  initialFactors,
  email,
  emailVerified,
}: {
  initialFactors: EnrolledFactorItem[];
  email: string;
  emailVerified: boolean;
}) {
  const t = useTranslations("auth.mfa");
  const te = useTranslations("auth.errors");
  const router = useRouter();
  const [factors, setFactors] = useState<EnrolledFactorItem[]>(initialFactors);
  const [state, setState] = useState<"idle" | "reauth" | "scan" | "done">(
    initialFactors.length > 0 ? "done" : "idle",
  );
  const [draft, setDraft] = useState<{
    totpSecret: TotpSecret;
    qr: string;
    secret: string;
  } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [justEnrolled, setJustEnrolled] = useState(false);

  async function beginEnrollment() {
    setError(null);
    if (!emailVerified) {
      setError(te("email_not_confirmed"));
      return;
    }
    setBusy(true);
    try {
      const auth = getFirebaseClientAuth();
      const user = auth.currentUser;
      if (!user) {
        setBusy(false);
        setState("reauth");
        return;
      }
      await user.reload();
      const started = await startTotpEnrollment(user, "Tori");
      setDraft({
        totpSecret: started.totpSecret,
        qr: started.qrDataUrl,
        secret: started.secretKey,
      });
      setState("scan");
    } catch (err) {
      const key = authErrorKey(err);
      if (key === "requires_recent_login") {
        setState("reauth");
      } else {
        setError(key === "email_not_confirmed" ? te("email_not_confirmed") : t("error"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleReauth(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const auth = getFirebaseClientAuth();
      let user = auth.currentUser;
      if (user && user.email) {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
      } else {
        const cred = await signInWithEmailAndPassword(auth, email, password);
        user = cred.user;
      }
      await user.reload();
      const started = await startTotpEnrollment(user, "Tori");
      setPassword("");
      setDraft({
        totpSecret: started.totpSecret,
        qr: started.qrDataUrl,
        secret: started.secretKey,
      });
      setState("scan");
    } catch (err) {
      const key = authErrorKey(err);
      setError(te(key));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnenroll(factorId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await unenrollTotpAction({ factorId });
      if (!res.ok) {
        setError(t("error"));
        return;
      }
      const auth = getFirebaseClientAuth();
      if (auth.currentUser) {
        await auth.currentUser.reload().catch(() => {});
        await createServerSessionFromUser(auth.currentUser).catch(() => {});
      }
      const next = factors.filter((f) => f.id !== factorId);
      setFactors(next);
      setJustEnrolled(false);
      if (next.length === 0) setState("idle");
      router.refresh();
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }

  if (state === "done") {
    return (
      <div className="grid gap-4">
        <p role="status" data-testid="mfa-status" className="font-medium">
          {justEnrolled ? t("done") : t("enrolled")}
        </p>
        {factors.length > 0 ? (
          <ul className="grid gap-2" data-testid="mfa-factors-list">
            {factors.map((f) => (
              <li
                key={f.id}
                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
              >
                <span>{f.friendlyName}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  data-testid="mfa-unenroll"
                  onClick={() => handleUnenroll(f.id)}
                >
                  {busy ? t("unenrolling") : t("unenroll")}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (state === "reauth") {
    return (
      <form method="post" noValidate onSubmit={handleReauth} className="mx-auto grid w-full max-w-sm gap-4">
        <p className="text-sm text-muted-foreground">{t("reauthPrompt")}</p>
        <FormField label={t("reauthPassword")} error={error ?? undefined}>
          {(a) => (
            <PasswordInput
              {...a}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </FormField>
        <Button type="submit" disabled={busy || password.length === 0}>
          {t("reauthSubmit")}
        </Button>
      </form>
    );
  }

  if (state === "idle") {
    return (
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">{t("notEnrolled")}</p>
        {!emailVerified ? (
          <p role="alert" className="text-sm font-medium text-amber-700 dark:text-amber-300">
            {te("email_not_confirmed")}
          </p>
        ) : null}
        <Button
          data-testid="mfa-start"
          disabled={busy || !emailVerified}
          onClick={beginEnrollment}
        >
          {t("start")}
        </Button>
        {error ? (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form
      method="post"
      noValidate
      className="mx-auto grid w-full max-w-sm gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const auth = getFirebaseClientAuth();
          const user = auth.currentUser;
          if (!user || !draft) {
            setState("reauth");
            return;
          }
          await completeTotpEnrollment(user, draft.totpSecret, code, "Authenticator app");
          setJustEnrolled(true);
          setFactors((prev) => [
            ...prev,
            { id: draft.totpSecret.secretKey.slice(0, 8), friendlyName: "Authenticator app" },
          ]);
          setState("done");
          router.refresh();
        } catch (err) {
          const key = authErrorKey(err);
          setError(key === "over_request_rate_limit" ? te("over_request_rate_limit") : t("invalid"));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-center text-sm text-muted-foreground">{t("scan")}</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- QR is a local data: PNG generated from otpauth URL */}
      <img
        src={draft!.qr}
        alt={t("qrAlt")}
        width={176}
        height={176}
        className="mx-auto rounded-md border bg-white p-2"
      />
      <div className="grid gap-1 rounded-md bg-muted px-3 py-2.5 text-center">
        <p className="text-xs text-muted-foreground">{t("secret")}</p>
        <bdi className="font-mono text-sm tracking-wider [overflow-wrap:anywhere]" data-testid="mfa-secret">
          {draft!.secret}
        </bdi>
      </div>
      <FormField label={t("code")} error={error ?? undefined}>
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
      <Button type="submit" disabled={busy || code.length !== 6}>
        {t("confirm")}
      </Button>
    </form>
  );
}
