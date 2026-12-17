// Returns variable NAMES only (never a value) so the operator log can say exactly what is missing.
export function missingPublicConfig(env: { siteUrl?: string }): string[] {
  const missing: string[] = [];
  if (!env.siteUrl || env.siteUrl.trim() === "") missing.push("NEXT_PUBLIC_SITE_URL");
  return missing;
}

/** Server-side secrets without which a customer-facing flow fails closed at the first request (a booking cannot be signed). Names only. */
export function missingServerConfig(env: { bookingTokenSecret?: string; databaseUrl?: string }): string[] {
  const missing: string[] = [];
  if ((env.bookingTokenSecret ?? "").length < 32) missing.push("BOOKING_TOKEN_SECRET");
  if (env.databaseUrl !== undefined && env.databaseUrl.trim() === "") missing.push("CLOUD_SQL_DATABASE_URL");
  return missing;
}
