import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";

/** Backtest a bot plan before it's activated: { strategyId, assetId, params } → trades, win rate, P&L, drawdown on recent history. */
export const POST = route(async (req) => {
  await requireUser();
  const b = await parse(req, z.object({ strategyId: z.string().max(60), assetId: z.string().uuid(), params: z.record(z.string(), z.any()).default({}) }));
  const { backtest } = await import("@/server/bots/runner");
  try {
    const r: any = await backtest(b.strategyId, b.assetId, b.params, { timeframe: "1h" });
    return ok({ ok: true, ...r, trades: undefined, equity: undefined });
  } catch (e: any) { return ok({ ok: false, reason: e.message }); }
});
