"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";

let cachedAuth: Auth | null = null;

export function getPublicTenantId(): string {
  const tenantId = process.env.NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI?.trim();
  if (!tenantId) {
    throw new Error("NEXT_PUBLIC_FIREBASE_TENANT_ID_TORI is not configured.");
  }
  return tenantId;
}

function getFirebaseClientApp(): FirebaseApp {
  if (getApps().length > 0) {
    return getApp();
  }
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim();
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim();
  if (!apiKey || !authDomain) {
    throw new Error("NEXT_PUBLIC_FIREBASE_API_KEY and NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN must be configured.");
  }
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    authDomain.replace(/\.firebaseapp\.com$/i, "");

  return initializeApp({
    apiKey,
    authDomain,
    projectId,
  });
}

export function getFirebaseClientAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const auth = getAuth(getFirebaseClientApp());
  auth.tenantId = getPublicTenantId();
  cachedAuth = auth;
  return auth;
}
