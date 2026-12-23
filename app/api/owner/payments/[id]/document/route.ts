import { z } from "zod";
import { api, assertSameOrigin, fail } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { retryDocument } from "@/modules/payments/service";

export const POST = api<{ id: string }>(async (req, { id }) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  if (!z.uuid().safeParse(id).success) throw fail("NOT_FOUND", "לא נמצא.");
  return retryDocument(ctx, id);
}, { lab: false });
