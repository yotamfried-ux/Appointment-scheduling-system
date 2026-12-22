import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { ConnectionInput } from "@/modules/payments/schema";
import { removeConnection, saveConnection } from "@/modules/payments/service";

// The keys arrive here once, are encrypted, and are never sent back (PAY-01).
export const PUT = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  return { connection: await saveConnection(ctx, parse(ConnectionInput, await readJson(req))) };
}, { lab: false });

export const DELETE = api(async (req) => {
  assertSameOrigin(req);
  await removeConnection(await ownerContext());
  return { connection: null };
}, { lab: false });
