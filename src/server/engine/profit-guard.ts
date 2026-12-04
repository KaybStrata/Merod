import "@/lib/server-only-shim";
import { one } from "../db";

const px = (n: number) => n >= 1 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 2 : 4, minimumFractionDigits: 2 })}` : `$${n.toPrecision(4).replace(/0+$/, "").replace(/\.$/, "")}`;

/**
 * "Only sell in profit": a sale is held until the price beats what was paid. Comes from either
 *   • an active skill / point / rule that says so (exactly as written: any profit, or the minimum it names), or
 *   • the Settings → Risk switch (its own minimum, 0 = any profit).
 * Turning the skill off (or deleting it) stops it right away. Returns null when the sale may go ahead, or a plain-English
 * note when it's held. A sale with no known cost basis is allowed (nothing to compare against).
 * `price` should be what the sale really brings in (after spread and fees) — the order engine passes that.
 */
export async function heldForProfit(userId: string, price: number, cost: number | null | undefined, symbol: string, ctx?: { source?: string | null; ref?: string | null }): Promise<string | null> {
  if (!cost || !(cost > 0) || !(price > 0)) return null;
  const r = await one<{ on: boolean; min: string }>("SELECT sell_only_in_profit AS on, min_profit_pct AS min FROM risk_settings WHERE user_id=$1", [userId]).catch(() => null);
  const { activeRules } = await import("../skills");
  const sk = await activeRules(userId, { source: ctx?.source ?? null, ref: ctx?.ref ?? null }).catch(() => ({} as any));
  if (!r?.on && !sk.profitOnly) return null;
  const min = Math.max(r?.on ? Number(r.min ?? 0) : 0, sk.profitOnly ? Number(sk.minProfitPct ?? 0) : 0);
  // Any profit = strictly above cost (a sale at exactly break-even isn't a profit).
  const need = min > 0 ? cost * (1 + min / 100) : cost * 1.000001;
  if (price >= need) return null;
  const g = ((price - cost) / cost) * 100;
  return `${symbol}: sale held, only selling in profit. Bought at ${px(cost)}, would get ${px(price)} after fees (${g >= 0 ? "up" : "down"} ${Math.abs(g).toFixed(2)}%); sells once it's above ${px(need)}${min > 0 ? ` (up ${min}%)` : " (any profit)"}.`;
}
