import { z } from "zod";
import { api, assertSameOrigin, fail, parse, readJson } from "@/lib/api/http";
import { ownerContext } from "@/modules/booking/owner/service";
import { PackageSellBody } from "@/modules/payments/schema";
import { customerPackages, sellPackage } from "@/modules/payments/service";

const id = (v: string) => {
  if (!z.uuid().safeParse(v).success) throw fail("NOT_FOUND", "לא נמצא.");
  return v;
};
export const GET = api<{ id: string }>(async (_req, p) => ({ items: await customerPackages(await ownerContext(), id(p.id)) }), { lab: false });
export const POST = api<{ id: string }>(async (req, p) => {
  assertSameOrigin(req);
  const ctx = await ownerContext();
  return sellPackage(ctx, id(p.id), parse(PackageSellBody, await readJson(req)));
}, { lab: false });
