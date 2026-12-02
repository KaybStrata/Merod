import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

/** GET → your option contracts (held, with value and P&L) and recent option trades. Paper only. */
export const GET = route(async () => {
  const u = await requireUser();
  const [positions, trades] = await Promise.all([
    q<any>(`SELECT a.id, a.name, a.symbol, a.last_price, a.option_meta, p.quantity, p.avg_cost FROM positions p JOIN assets a ON a.id=p.asset_id
             WHERE p.user_id=$1 AND p.quantity > 0 AND a.asset_class='option' ORDER BY (a.option_meta->>'expiry') LIMIT 100`, [u.id]),
    q<any>(`SELECT o.id, o.side, o.status, o.source, o.filled_quantity, o.avg_fill_price, o.realized_pnl, o.updated_at, a.name, a.id AS asset_id FROM orders o JOIN assets a ON a.id=o.asset_id
             WHERE o.user_id=$1 AND a.asset_class='option' ORDER BY o.updated_at DESC LIMIT 60`, [u.id]),
  ]);
  return ok({
    positions: positions.map((p) => {
      const qty = Number(p.quantity), px = Number(p.last_price ?? 0), cost = Number(p.avg_cost ?? 0);
      return { id: p.id, name: p.name, symbol: p.symbol, contracts: qty, price: px, value: qty * px, cost: qty * cost, pnl: qty * (px - cost),
        underlying: p.option_meta?.underlying, underlyingPrice: p.option_meta?.underlying_price ?? null, daysLeft: p.option_meta?.days_left ?? null, right: p.option_meta?.right, strike: p.option_meta?.strike };
    }),
    trades: trades.map((t) => ({ id: t.id, at: t.updated_at, side: t.side, status: t.status, source: t.source, name: t.name, assetId: t.asset_id,
      contracts: Number(t.filled_quantity ?? 0), price: t.avg_fill_price != null ? Number(t.avg_fill_price) : null, pnl: t.side === "sell" && t.realized_pnl != null ? Number(t.realized_pnl) : null })),
  });
});
