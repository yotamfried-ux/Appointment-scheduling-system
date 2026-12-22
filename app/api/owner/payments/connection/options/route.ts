import { api, assertSameOrigin, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { OptionsInput } from "@/modules/payments/schema";
import { saveOptions } from "@/modules/payments/service";

export const PUT = api(async (req) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  return { connection: await saveOptions(ctx, parse(OptionsInput, await readJson(req))) };
}, { lab: false });
