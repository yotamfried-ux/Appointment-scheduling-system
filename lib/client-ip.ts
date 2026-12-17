/** The caller's address from reverse-proxy headers (Cloud Run sets x-forwarded-for). */
export const ipFromHeaders = (h: Pick<Headers, "get">) => (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "unknown").trim();
