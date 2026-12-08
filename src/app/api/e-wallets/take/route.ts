import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { takeableProfit, takeProfit } from "@/server/ewallets";

/** GET → profit you can take as cash, per kind of trading. POST { walletId, source?, amount? } → take it into an e-wallet. */
export const GET = route(async () => {
  const u = await requireUser();
  return ok(await takeableProfit(u.id));
});
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`ew-take:${u.id}`, 60, 60);
  const b = await parse(req, z.object({ walletId: z.string().uuid(), source: z.string().max(40).nullable().optional(), amount: z.number().positive().max(1e9).nullable().optional() }));
  return ok(await takeProfit(u.id, b));
});
