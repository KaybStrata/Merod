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
/** Profit-made windows: key → seconds (null = all time, "today" = since midnight). `custom` comes from ?seconds=. */
const WINDOWS: [string, number | "today" | null][] = [["1m", 60], ["15m", 900], ["30m", 1800], ["1h", 3600], ["6h", 21_600], ["today", "today"], ["7d", 604_800], ["all", null]];

export const GET = route(async (req) => {
  const u = await requireUser();
  const custom = Number(new URL(req.url).searchParams.get("seconds"));
  const wins: [string, number | "today" | null][] = [...WINDOWS, ...(Number.isFinite(custom) && custom >= 60 ? [["custom", Math.min(custom, 10 * 365 * 86_400)] as [string, number]] : [])];
  const accts = await q<any>(`SELECT t.id, t.label, t.kind, t.provider_id, t.network, t.cash_balance, t.metadata, t.external_ref,
      COALESCE((SELECT SUM(p.quantity * COALESCE(a.last_price,0)) FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.account_id=t.id AND p.quantity > 0),0) AS held,
      (SELECT COUNT(*)::int FROM positions p WHERE p.account_id=t.id AND p.quantity > 0) AS positions,
      (SELECT MAX(a.price_updated_at) FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.account_id=t.id AND p.quantity > 0) AS priced_at
    FROM trading_accounts t WHERE t.user_id=$1 AND t.status='active' AND NOT COALESCE((t.metadata->>'watch_only')::boolean, false) ORDER BY t.created_at`, [u.id]);
  // Profit made = sold trades only (no holding value), per account: today, last 7 days, all time.
  const cond = (w: number | "today" | null) => w === null ? "TRUE" : w === "today" ? "updated_at >= date_trunc('day', now())" : `updated_at > now() - make_interval(secs => ${Number(w)})`;
  const cols = wins.map(([k, w]) => `COALESCE(SUM(realized_pnl) FILTER (WHERE ${cond(w)}),0) AS "p_${k}", COUNT(*) FILTER (WHERE ${cond(w)})::int AS "n_${k}"`).join(", ");
  const prof = new Map<string, Record<string, { pnl: number; sells: number }>>();
  for (const r of await q<any>(`SELECT account_id, ${cols} FROM orders WHERE user_id=$1 AND side='sell' AND status IN ('filled','partially_filled') GROUP BY account_id`, [u.id]))
    prof.set(r.account_id, Object.fromEntries(wins.map(([k]) => [k, { pnl: Number(r[`p_${k}`]), sells: r[`n_${k}`] }])));
  const zero = Object.fromEntries(wins.map(([k]) => [k, { pnl: 0, sells: 0 }]));
  const out: any[] = [];
  const seenBroker = new Set<string>();
  for (const a of accts) {
    // The same broker account linked twice is one account: count its money once.
    if (a.kind === "brokerage" && a.metadata?.byo_keys) {
      const key = `${a.provider_id}:${a.metadata?.environment ?? "production"}`;
      if (seenBroker.has(key)) continue;
      seenBroker.add(key);
    }
    const paper = a.kind === "paper" || a.metadata?.environment === "sandbox";
    const market = a.kind === "paper" ? "both" : a.kind === "brokerage" && !EXCHANGES.has(a.provider_id) ? "usd" : "crypto";
    let cash = Number(a.cash_balance ?? 0), live = false;
    if (a.provider_id === "alpaca_trading" && a.metadata?.byo_keys) {
      try { const { alpacaBalance } = await import("@/server/wallet/service"); cash = (await alpacaBalance(u.id, paper ? "sandbox" : "production")).cash; live = true; } catch { /* keep the stored balance */ }
    }
    out.push({ id: a.id, label: a.label, kind: a.kind, provider: a.provider_id, network: a.network, paper, market, cash: r2(cash), held: r2(Number(a.held)), total: r2(cash + Number(a.held)),
      positions: a.positions, liveFromBroker: live, pricedAt: a.priced_at, profit: prof.get(a.id) ?? zero });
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
    windows: wins.map(([k]) => k),
    profit: Object.fromEntries((["usd", "crypto", "paper"] as const).map((g) => {
      const f = (x: any) => (g === "paper" ? x.paper : !x.paper && x.market === g);
      return [g, Object.fromEntries(wins.map(([k]) => [k, { pnl: r2(out.filter(f).reduce((s, x) => s + x.profit[k].pnl, 0)), sells: out.filter(f).reduce((s, x) => s + x.profit[k].sells, 0) }]))];
    })),
    at: new Date().toISOString(),
  });
});
