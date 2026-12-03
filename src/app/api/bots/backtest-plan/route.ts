import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { one } from "@/server/db";

/**
 * Backtest a bot plan before it's activated: { strategyId, assetId, params } → how it would have done on recent history,
 * in plain numbers: dollars made/lost on the plan's own trade size, wins/losses, and whether a coin was still held
 * (and down) at the end — the usual reason "won 100%" can still be a loss.
 */
export const POST = route(async (req) => {
  await requireUser();
  const b = await parse(req, z.object({ strategyId: z.string().max(60), assetId: z.string().uuid(), params: z.record(z.string(), z.any()).default({}) }));
  const { backtest } = await import("@/server/bots/runner");
  try {
    const amount = Number(b.params.amount_usd) > 0 ? Number(b.params.amount_usd) : 1000;
    const r: any = await backtest(b.strategyId, b.assetId, b.params, { timeframe: "1h", startCash: amount });
    const a = await one<any>("SELECT symbol FROM assets WHERE id=$1", [b.assetId]);
    const trades: any[] = r.trades ?? [];
    const sells = trades.filter((t) => t.side === "sell");
    const last = trades.at(-1);
    const heldAtEnd = last?.side === "buy";
    const realized = sells.reduce((s, t) => s + Number(t.pnl ?? 0), 0);
    const total = Number(r.endValue) - Number(r.startValue);
    return ok({
      ok: true, ...r, trades: undefined, equity: undefined,
      symbol: a?.symbol ?? null, days: Math.max(1, Math.round(r.bars / 24)), amount,
      buys: trades.filter((t) => t.side === "buy").length, sells: sells.length, wins: sells.filter((t) => Number(t.pnl) >= 0).length,
      realizedUsd: Math.round(realized * 100) / 100, totalUsd: Math.round(total * 100) / 100,
      heldAtEnd, unsoldUsd: Math.round((total - realized) * 100) / 100,
    });
  } catch (e: any) { return ok({ ok: false, reason: e.message }); }
});
