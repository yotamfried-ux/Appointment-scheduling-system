"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { signOut as firebaseSignOut } from "firebase/auth";
import { Button } from "@/components/ui/button";
import { getFirebaseClientAuth } from "@/lib/firebase/client";

export function LogoutButton() {
  const t = useTranslations("nav");
  const router = useRouter();
  const logout = async () => {
    try {
      await firebaseSignOut(getFirebaseClientAuth());
    } catch {
      // Best-effort client sign-out; server cookie revocation is authoritative
    }
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/");
    router.refresh();
  };
  return (
    <Button variant="outline" size="sm" onClick={logout}>
      {t("signOut")}
    </Button>
  );
}
