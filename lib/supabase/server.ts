import { createToriCloudSqlClient, getToriCookieUser } from "@/lib/cloudsql-client";

export async function createClient() {
  const user = await getToriCookieUser();
  return createToriCloudSqlClient(user, false);
}
