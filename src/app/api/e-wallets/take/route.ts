import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { takeableProfit, takeProfit } from "@/server/ewallets";

/** GET → profit you can take as cash, per kind of trading. POST { walletId, source?, amount? } → take it into an e-wallet. */
export const GET = route(async (req) => {
  const u = await requireUser();
  const n = Number(new URL(req.url).searchParams.get("allsee") ?? 0);
  return ok(await takeableProfit(u.id, Number.isInteger(n) && n >= 1 && n <= 1000 ? { allsee: n } : undefined));
});
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`ew-take:${u.id}`, 60, 60);
  const b = await parse(req, z.object({ walletId: z.string().uuid(), source: z.string().max(40).nullable().optional(), amount: z.number().positive().max(1e9).nullable().optional() }));
  return ok(await takeProfit(u.id, b));
});
