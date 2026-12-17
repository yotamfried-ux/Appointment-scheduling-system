/**
 * Returns true if running in a preview deployment environment (APP_ENV=preview).
 */
export function isPreviewEnvironment(): boolean {
  return process.env.APP_ENV === "preview";
}

/**
 * Checks whether this deployment is a Preview environment WITHOUT an authorized dedicated database.
 */
export function isPreviewWithoutDb(): boolean {
  if (process.env.APP_ENV !== "preview") {
    return false;
  }

  const dbUrl = process.env.DATABASE_URL || process.env.CLOUD_SQL_DATABASE_URL;
  if (!dbUrl || dbUrl.trim() === "") {
    return true;
  }

  if (
    dbUrl.includes("placeholder") ||
    dbUrl.includes(".invalid") ||
    dbUrl.includes("preview-isolated") ||
    dbUrl.includes("localhost") ||
    dbUrl.includes("127.0.0.1")
  ) {
    return true;
  }

  return false;
}
