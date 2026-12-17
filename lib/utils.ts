import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { isPreviewWithoutDb } from "@/lib/preview-isolation";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// True when valid, non-isolated database env vars are configured.
export const hasEnvVars = Boolean(
  !isPreviewWithoutDb() && (process.env.DATABASE_URL || process.env.CLOUD_SQL_DATABASE_URL)
);
