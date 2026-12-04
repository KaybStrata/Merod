import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";

/** GET → paper strategies, what real money still needs, and a starting plan (Map's Jump in panel). */
const cache = new Map<string, { at: number; items: any[] }>();
export const GET = route(async () => {
  const u = await requireUser();
  const { paperStrategies, readiness, buildPlan } = await import("@/server/jump-in");
  // The list of paper strategies (with 7-day results) is cached for 15 s so reopening Jump in is instant.
  const hit = cache.get(u.id);
  const items = hit && Date.now() - hit.at < 15_000 ? hit.items : await paperStrategies(u.id);
  if (!hit || hit.items !== items) cache.set(u.id, { at: Date.now(), items });
  const rd = await readiness(u.id);
  return ok({
    plan: buildPlan(items, { totalUsd: 0 }),
    readiness: { ...rd, marketBlock: undefined, markets: Object.fromEntries((["crypto", "stock", "mixed"] as const).map((m) => [m, rd.marketBlock(m)])) },
  });
});

const Item = z.object({
  key: z.string(), kind: z.enum(["bot", "agent", "auton", "auto"]), accountId: z.string().uuid().nullable().optional(), mode: z.enum(["replace", "copy"]).optional(), id: z.string().uuid().nullable(), name: z.string().max(120), include: z.boolean(),
  market: z.enum(["crypto", "stock", "mixed"]), paperPnl7d: z.number(), sells7d: z.number(), wins7d: z.number(), coinsNow: z.number(),
  budgetUsd: z.number().min(0).max(1e9), perTradeUsd: z.number().min(0).max(1e8), coins: z.number().int().min(0).max(1000),
  takeProfitPct: z.number().min(0).max(1000).nullable(), stopLossPct: z.number().min(0).max(100).nullable(),
});

/** POST { plan, code } → go live with real money (2FA required). */
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ plan: z.object({ items: z.array(Item).max(200), totalUsd: z.number().min(0), keepPaper: z.boolean() }), code: z.string().min(6).max(8) }));
  const { executeJumpIn } = await import("@/server/jump-in");
  return ok(await executeJumpIn(u.id, b.plan as any, b.code));
});
