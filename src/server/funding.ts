import "@/lib/server-only-shim";
import { one, q } from "./db";
import { HttpError } from "./errors";

/**
 * Trading wallets: Talk mode and each AllSee choose which e-wallet pays for their crypto buys and their stock buys,
 * so they don't take from main trading cash. When those coins/shares sell, that share of the money goes back to the
 * e-wallet. Paper money only (real money always trades from your broker / exchange).
 *   scope  'talk' | 'allsee:N'      market 'crypto' | 'stock'
 */
export type Market = "crypto" | "stock";
export const marketOf = (assetClass: string): Market => (assetClass === "crypto" ? "crypto" : "stock");
export const MARKET_LABEL: Record<Market, string> = { crypto: "crypto", stock: "stocks" };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The pick for this scope + market: undefined = not picked yet; null = main cash; else the wallet. */
export async function getChoice(userId: string, scope: string, market: Market): Promise<{ walletId: string; name: string; balance: number } | null | undefined> {
  const r = await one<any>(`SELECT c.wallet_id, w.name, w.balance FROM trading_wallet_choice c LEFT JOIN e_wallets w ON w.id=c.wallet_id
                             WHERE c.user_id=$1 AND c.scope=$2 AND c.market=$3`, [userId, scope, market]).catch(() => null);
  if (!r) return undefined;
  if (!r.wallet_id || !r.name) return null;
  return { walletId: r.wallet_id, name: r.name, balance: Number(r.balance) };
}

export async function choices(userId: string, scope: string) {
  const out: Record<Market, { walletId: string; name: string; balance: number } | null | undefined> = { crypto: undefined, stock: undefined };
  for (const m of ["crypto", "stock"] as Market[]) out[m] = await getChoice(userId, scope, m);
  return out;
}

/** Set by you (a button in Talk / AllSee, or the settings card); never by the AI on its own. walletId null = main cash. */
export async function setChoice(userId: string, scope: string, market: Market, walletId: string | null) {
  if (!/^(talk|allsee:\d{1,4})$/.test(scope)) throw new HttpError(400, "Unknown place");
  if (walletId && !(await one("SELECT 1 FROM e_wallets WHERE id=$1 AND user_id=$2", [walletId, userId]))) throw new HttpError(404, "E-wallet not found");
  await q(`INSERT INTO trading_wallet_choice (user_id, scope, market, wallet_id) VALUES ($1,$2,$3,$4)
           ON CONFLICT (user_id, scope, market) DO UPDATE SET wallet_id=$4, updated_at=now()`, [userId, scope, market, walletId]);
  return getChoice(userId, scope, market);
}

export const scopeLabel = (scope: string) => (scope === "talk" ? "Talk mode" : scope === "allsee:1" ? "AllSee" : `AllSee ${scope.split(":")[1]}`);

/**
 * Before a paper buy is reserved: move what it needs from the chosen e-wallet into trading cash.
 * Returns the wallet that paid (or null = main cash). Throws when the wallet is short, so main cash is never used instead.
 */
export async function fundBuy(userId: string, walletId: string, accountId: string, need: number, orderId: string) {
  const amt = r2(need);
  if (!(amt > 0)) return;
  const w = await one<any>("SELECT name, balance FROM e_wallets WHERE id=$1 AND user_id=$2", [walletId, userId]);
  if (!w) throw new HttpError(404, "The e-wallet picked for these buys no longer exists. Pick another.");
  if (Number(w.balance) + 1e-9 < amt) throw new HttpError(400, `${w.name} only has $${Number(w.balance).toFixed(2)}; this buy needs $${amt.toFixed(2)}. Add money to ${w.name} or pick another wallet (main cash isn't used).`);
  const { moveMoney } = await import("./ewallets");
  await moveMoney(userId, { from: { wallet: walletId }, to: { trading: true }, amount: amt, accountId, ref: { orderId, note: "Paid for a buy" } });
  await q("UPDATE orders SET funding_wallet_id=$2 WHERE id=$1", [orderId, walletId]);
}

/** After the buy finished: record what the wallet now owns, and send any unused money back to it. */
export async function settleBuy(userId: string, walletId: string, need: number, order: any) {
  const filledQty = Number(order.filled_quantity ?? 0);
  const cost = filledQty > 0 ? filledQty * Number(order.avg_fill_price ?? 0) + Number(order.fees_usd ?? 0) + Number(order.platform_fee_usd ?? 0) : 0;
  const open = ["validated", "submitted", "accepted", "open", "partially_filled", "pending_approval", "routing", "working"].includes(order.status) && filledQty === 0;
  if (open) return; // still working: the money stays reserved for it in trading cash
  if (filledQty > 0) await q("INSERT INTO wallet_lots (user_id, wallet_id, account_id, asset_id, order_id, qty, cost_usd) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [userId, walletId, order.account_id, order.asset_id, order.id, filledQty, r2(cost)]);
  const back = r2(need - cost);
  if (back >= 0.01) {
    const { moveMoney } = await import("./ewallets");
    await moveMoney(userId, { from: { trading: true }, to: { wallet: walletId }, amount: back, accountId: order.account_id, ref: { orderId: order.id, note: "Unused money from a buy" } }).catch(() => null);
  }
}

/** After any paper sale: coins an e-wallet paid for go back to it as money (oldest first), cost plus profit or minus loss. */
export async function returnSaleToWallets(order: any) {
  if (!order?.is_paper || order.side !== "sell") return;
  const sold = Number(order.filled_quantity ?? 0);
  if (!(sold > 0)) return;
  if (await one("SELECT 1 FROM e_wallet_entries WHERE order_id=$1 AND kind='from_trading' AND note LIKE 'Sale of coins%' LIMIT 1", [order.id])) return; // once per sale
  const lots = await q<any>("SELECT * FROM wallet_lots WHERE account_id=$1 AND asset_id=$2 AND qty > 0 ORDER BY id", [order.account_id, order.asset_id]);
  if (!lots.length) return;
  const net = sold * Number(order.avg_fill_price ?? 0) - Number(order.fees_usd ?? 0) - Number(order.platform_fee_usd ?? 0);
  let left = sold;
  const perWallet = new Map<string, number>();
  for (const l of lots) {
    if (left <= 1e-12) break;
    const take = Math.min(Number(l.qty), left);
    left -= take;
    const k = take / Number(l.qty);
    await q("UPDATE wallet_lots SET qty = qty - $2, cost_usd = cost_usd * (1 - $3) WHERE id=$1", [l.id, take, k]);
    perWallet.set(l.wallet_id, (perWallet.get(l.wallet_id) ?? 0) + net * (take / sold));
  }
  const { moveMoney } = await import("./ewallets");
  for (const [walletId, amt] of perWallet) {
    const a = r2(amt);
    if (a < 0.01) continue;
    try {
      await moveMoney(order.user_id, { from: { trading: true }, to: { wallet: walletId }, amount: a, accountId: order.account_id, ref: { orderId: order.id, note: "Sale of coins this e-wallet paid for" } });
    } catch { /* trading cash reserved elsewhere: stays in trading */ }
  }
}

/** For the "which wallet?" question: your e-wallets with balances. */
export async function walletOptions(userId: string) {
  return (await q<any>("SELECT id, name, balance FROM e_wallets WHERE user_id=$1 ORDER BY created_at", [userId])).map((w) => ({ id: w.id, name: w.name, balance: r2(Number(w.balance)) }));
}
