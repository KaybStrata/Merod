import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

const EXCHANGES = new Set(["coinbase_advanced", "kraken", "gemini", "bitstamp", "cryptocom", "binance_us", "okx_us"]);
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Live funds, split two ways so they're never confused: 🇺🇸 US dollars (stock brokers like Alpaca: cash + stocks held)
 * and 🪙 crypto (exchanges and wallets: coins held at live prices + cash). Real money and paper are separate too.
 * Alpaca live cash is read straight from Alpaca when possible.
 */
export const GET = route(async () => {
  const u = await requireUser();
  const accts = await q<any>(`SELECT t.id, t.label, t.kind, t.provider_id, t.network, t.cash_balance, t.metadata,
      COALESCE((SELECT SUM(p.quantity * COALESCE(a.last_price,0)) FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.account_id=t.id AND p.quantity > 0),0) AS held,
      (SELECT COUNT(*)::int FROM positions p WHERE p.account_id=t.id AND p.quantity > 0) AS positions,
      (SELECT MAX(a.price_updated_at) FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.account_id=t.id AND p.quantity > 0) AS priced_at
    FROM trading_accounts t WHERE t.user_id=$1 AND t.status='active' AND NOT COALESCE((t.metadata->>'watch_only')::boolean, false) ORDER BY t.created_at`, [u.id]);
  // Profit made = sold trades only (no holding value), per account: today, last 7 days, all time.
  const prof = new Map<string, { today: number; d7: number; all: number; sells: number }>();
  for (const r of await q<any>(`SELECT account_id, COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at >= date_trunc('day', now())),0) AS today,
        COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at > now() - interval '7 days'),0) AS d7, COALESCE(SUM(realized_pnl),0) AS all_time, COUNT(*)::int AS sells
      FROM orders WHERE user_id=$1 AND side='sell' AND status IN ('filled','partially_filled') GROUP BY account_id`, [u.id]))
    prof.set(r.account_id, { today: Number(r.today), d7: Number(r.d7), all: Number(r.all_time), sells: r.sells });
  const out: any[] = [];
  for (const a of accts) {
    const paper = a.kind === "paper" || a.metadata?.environment === "sandbox";
    const market = a.kind === "paper" ? "both" : a.kind === "brokerage" && !EXCHANGES.has(a.provider_id) ? "usd" : "crypto";
    let cash = Number(a.cash_balance ?? 0), live = false;
    if (a.provider_id === "alpaca_trading" && a.metadata?.byo_keys) {
      try { const { alpacaBalance } = await import("@/server/wallet/service"); cash = (await alpacaBalance(u.id, paper ? "sandbox" : "production")).cash; live = true; } catch { /* keep the stored balance */ }
    }
    out.push({ id: a.id, label: a.label, kind: a.kind, provider: a.provider_id, network: a.network, paper, market, cash: r2(cash), held: r2(Number(a.held)), total: r2(cash + Number(a.held)),
      positions: a.positions, liveFromBroker: live, pricedAt: a.priced_at, profit: prof.get(a.id) ?? { today: 0, d7: 0, all: 0, sells: 0 } });
  }
  const sum = (f: (x: any) => boolean, k: "cash" | "held" | "total") => r2(out.filter(f).reduce((s, x) => s + x[k], 0));
  const real = (x: any) => !x.paper;
  return ok({
    accounts: out,
    real: {
      usd: { cash: sum((x) => real(x) && x.market === "usd", "cash"), held: sum((x) => real(x) && x.market === "usd", "held"), total: sum((x) => real(x) && x.market === "usd", "total") },
      crypto: { cash: sum((x) => real(x) && x.market === "crypto", "cash"), held: sum((x) => real(x) && x.market === "crypto", "held"), total: sum((x) => real(x) && x.market === "crypto", "total") },
    },
    paper: { cash: sum((x) => x.paper, "cash"), held: sum((x) => x.paper, "held"), total: sum((x) => x.paper, "total") },
    profit: Object.fromEntries((["usd", "crypto", "paper"] as const).map((g) => {
      const f = (x: any) => (g === "paper" ? x.paper : !x.paper && x.market === g);
      const t = (k: "today" | "d7" | "all") => r2(out.filter(f).reduce((s, x) => s + x.profit[k], 0));
      return [g, { today: t("today"), d7: t("d7"), all: t("all"), sells: out.filter(f).reduce((s, x) => s + x.profit.sells, 0) }];
    })),
    at: new Date().toISOString(),
  });
});
