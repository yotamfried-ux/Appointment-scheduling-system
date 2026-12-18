"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import {
  getMultiFactorResolver,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type MultiFactorError,
  type MultiFactorResolver,
} from "firebase/auth";
import { AuthCard, FormError } from "@/components/auth/auth-card";
import { FormField } from "@/components/patterns/form-field";
import { PasswordInput } from "@/components/patterns/password-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authErrorKey } from "@/lib/auth/errors";
import { loginSchema } from "@/lib/auth/schemas";
import { checkLoginRateLimitAction } from "@/app/auth/actions";
import { createServerSessionFromUser, resolveTotpSignIn } from "@/lib/auth/totp-client";
import { getFirebaseClientAuth } from "@/lib/firebase/client";

export function LoginForm({ verified = false }: { verified?: boolean }) {
  const t = useTranslations("auth");
  const tv = useTranslations("auth.validation");
  const tm = useTranslations("auth.mfa");
  const router = useRouter();
  const [serverErrorKey, setServerErrorKey] = useState<string | null>(null);
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);

  const schema = useMemo(() => loginSchema((k) => tv(k)), [tv]);
  type Values = z.infer<typeof schema>;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } });

  const onSubmit = handleSubmit(async ({ email, password }) => {
    setServerErrorKey(null);
    try {
      const rate = await checkLoginRateLimitAction({ email });
      if (!rate.ok) {
        setServerErrorKey(rate.errorKey);
        return;
      }

      const auth = getFirebaseClientAuth();
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);

      if (!cred.user.emailVerified) {
        await firebaseSignOut(auth).catch(() => {});
        setServerErrorKey("email_not_confirmed");
        return;
      }

      const sessionRes = await createServerSessionFromUser(cred.user);
      if (!sessionRes.ok) {
        setServerErrorKey(sessionRes.errorKey ?? "invalid_credentials");
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch (e) {
      const code = e && typeof e === "object" ? (e as { code?: unknown }).code : undefined;
      if (code === "auth/multi-factor-auth-required") {
        try {
          const auth = getFirebaseClientAuth();
          const resolver = getMultiFactorResolver(auth, e as MultiFactorError);
          setMfaResolver(resolver);
          setTotpCode("");
          return;
        } catch (mfaErr) {
          setServerErrorKey(authErrorKey(mfaErr));
          return;
        }
      }
      setServerErrorKey(authErrorKey(e));
    }
  });

  async function onSubmitTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaResolver) return;
    setServerErrorKey(null);
    setMfaBusy(true);
    try {
      const user = await resolveTotpSignIn(mfaResolver, totpCode);
      if (!user.emailVerified) {
        await firebaseSignOut(getFirebaseClientAuth()).catch(() => {});
        setMfaResolver(null);
        setServerErrorKey("email_not_confirmed");
        return;
      }
      const sessionRes = await createServerSessionFromUser(user);
      if (!sessionRes.ok) {
        setServerErrorKey(sessionRes.errorKey ?? "invalid_credentials");
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setServerErrorKey(authErrorKey(err));
    } finally {
      setMfaBusy(false);
    }
  }

  if (mfaResolver) {
    return (
      <AuthCard title={tm("title")} description={tm("description")}>
        <form method="post" onSubmit={onSubmitTotp} noValidate className="grid gap-5">
          <FormError message={serverErrorKey ? t(`errors.${serverErrorKey}`) : null} />
          <FormField label={tm("code")}>
            {(a) => (
              <Input
                {...a}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
              />
            )}
          </FormField>
          <Button type="submit" size="lg" className="w-full" disabled={mfaBusy || totpCode.length !== 6}>
            {mfaBusy ? tm("submitting") : tm("submit")}
          </Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={t("login.title")}
      description={verified ? t("login.verifiedNotice") : t("login.description")}
      footer={
        <>
          {t("login.noAccount")}{" "}
          <Link href="/auth/sign-up" className="font-medium text-primary underline-offset-4 hover:underline">
            {t("login.signUpLink")}
          </Link>
        </>
      }
    >
      <form method="post" onSubmit={onSubmit} noValidate className="grid gap-5">
        {serverErrorKey === "email_not_confirmed" ? (
          <div role="alert" data-testid="form-error" className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
            <p className="font-semibold">{t("errors.email_not_confirmed")}</p>
            <p className="mt-1 text-xs opacity-90">קישור האימות נשלח לתיבת הדואר בעת ההרשמה. אם לא קיבלתם אותו או שהקישור פג תוקף, תוכלו לבקש קישור חדש.</p>
            <div className="mt-2.5 flex items-center gap-3 text-xs font-medium">
              <Link href="/auth/error?expired=1" className="underline underline-offset-4 hover:opacity-80">
                שליחת קישור אימות חדש
              </Link>
            </div>
          </div>
        ) : (
          <FormError message={serverErrorKey ? t(`errors.${serverErrorKey}`) : null} />
        )}
        <FormField label={t("email")} error={errors.email?.message}>
          {(a) => <Input {...a} type="email" autoComplete="email" inputMode="email" placeholder={t("emailPlaceholder")} {...register("email")} />}
        </FormField>
        <FormField label={t("password")} error={errors.password?.message}>
          {(a) => <PasswordInput {...a} autoComplete="current-password" {...register("password")} />}
        </FormField>
        <div className="-mt-2 text-end text-sm">
          <Link href="/auth/forgot-password" className="text-primary underline-offset-4 hover:underline">
            {t("forgotPassword")}
          </Link>
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
          {isSubmitting ? t("login.submitting") : t("login.submit")}
        </Button>
      </form>
    </AuthCard>
  );
}
