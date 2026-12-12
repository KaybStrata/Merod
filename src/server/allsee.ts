import "@/lib/server-only-shim";
import { AsyncLocalStorage } from "node:async_hooks";
import { one, q } from "./db";

/**
 * AllSee: one bot that scans EVERYTHING and trades what the most signals agree on, then learns which signals really pay.
 *
 * Signals (each scored 0..1 for a coin/stock):
 *   mine_profit   – coins/stocks that made YOU money (sold trades, ≥60% won)
 *   mimic_buying  – the wallets you mimic bought it in the last 2 hours
 *   top_wallets   – profitable public Solana wallets (Birdeye) are trading it
 *   merod_buying  – other Merod traders bought it in the last 2 hours (counts only, never who)
 *   momentum      – a strong, liquid mover today (crypto and stocks; wild 200%+ pumps are skipped)
 *   tomo_lessons  – Tomo's learned sources talk about it
 * Score = Σ weight(signal) × strength. Weights start at 1 and move after every closed trade: signals whose trades win get
 * more say, losing ones less. Everything trades through the normal engine (risk checks, your skills and profit-only rule).
 */
export type SignalKey = "mine_profit" | "mimic_buying" | "top_wallets" | "merod_buying" | "momentum" | "tomo_lessons";
export const SIGNAL_LABEL: Record<SignalKey, string> = {
  mine_profit: "Made you money before", mimic_buying: "Wallets you mimic are buying", top_wallets: "Top wallets are trading it",
  merod_buying: "Other Merod traders are buying", momentum: "Strong mover today", tomo_lessons: "Tomo's lessons mention it",
};
type Sig = { key: SignalKey; strength: number; note: string };
type Cand = { assetId: string; symbol: string; assetClass: string; price: number; change24h: number | null; signals: Sig[]; score?: number };

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** Copycat tokens named almost like a famous coin ("BITGOIN", "ETHEREM", "BITCOINU"): never picked. */
const FAMOUS = ["BITCOIN", "ETHEREUM", "SOLANA", "DOGECOIN", "CARDANO", "RIPPLE", "TETHER", "BINANCE", "CHAINLINK", "LITECOIN", "POLKADOT"];
function lev(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function isLookalike(symbol: string) {
  const x = String(symbol).toUpperCase().replace(/[^A-Z]/g, "");
  return x.length >= 5 && FAMOUS.some((f) => x !== f && (lev(x, f) <= 2 || (x.startsWith(f) && x.length <= f.length + 2)));
}
/** Which AllSee (tab) this call is for: 1, 2, 3… Set per request with withAllSee(); defaults to the first. */
const allseeCtx = new AsyncLocalStorage<number>();
export const I = () => { const v = allseeCtx.getStore(); return Number.isInteger(v) && v! >= 1 && v! <= 1000 ? v! : 1; };
export const withAllSee = <T,>(inst: number | null | undefined, fn: () => Promise<T>) => allseeCtx.run(Number.isInteger(Number(inst)) && Number(inst) >= 1 ? Math.min(1000, Number(inst)) : 1, fn);
const DEFAULTS = { active: false, budget_usd: 1000, trade_usd: 50, max_open: 10, take_profit_pct: 5, stop_loss_pct: 0, min_score: 1.2, every_sec: 60, last_scan: {} };

export async function getAllSee(userId: string) {
  return (await one<any>(`SELECT * FROM allsee_settings WHERE user_id=$1 AND instance=${I()}`, [userId])) ?? { user_id: userId, instance: I(), ...DEFAULTS, last_run_at: null };
}

export async function setAllSee(userId: string, p: Partial<{ active: boolean; budgetUsd: number; tradeUsd: number; maxOpen: number; takeProfitPct: number; stopLossPct: number; minScore: number;
  top20Active: boolean; top20EveryHours: number; top20Usd: number; top20TpPct: number;
  autoBuy: boolean; realMoney: boolean; loop: boolean; markets: "both" | "crypto" | "stocks"; everySec: number; takeProfitUsd: number; topCoins: number; topStocks: number }>) {
  const c = await getAllSee(userId);
  const n = {
    active: p.active ?? c.active, budget: Math.max(10, p.budgetUsd ?? Number(c.budget_usd)), trade: Math.max(1, p.tradeUsd ?? Number(c.trade_usd)),
    max: Math.max(1, Math.min(100, Math.round(p.maxOpen ?? Number(c.max_open)))), tp: Math.max(0.01, p.takeProfitPct ?? Number(c.take_profit_pct)),
    sl: Math.max(0, p.stopLossPct ?? Number(c.stop_loss_pct)), min: Math.max(0.2, p.minScore ?? Number(c.min_score)),
  };
  const t20 = { on: p.top20Active ?? !!c.top20_active, every: Math.max(15 / 3600, p.top20EveryHours ?? Number(c.top20_every_hours ?? 4)), usd: Math.max(1, p.top20Usd ?? Number(c.top20_usd ?? 100)), tp: Math.max(0.001, p.top20TpPct ?? Number(c.top20_tp_pct ?? 0.02)) };
  const turningOn = t20.on && !c.top20_active;
  return one<any>(`INSERT INTO allsee_settings (user_id, instance, active, budget_usd, trade_usd, max_open, take_profit_pct, stop_loss_pct, min_score, top20_active, top20_every_hours, top20_usd, top20_tp_pct, next_run_at)
      VALUES ($1,${I()},$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
      ON CONFLICT (user_id, instance) DO UPDATE SET active=$2, budget_usd=$3, trade_usd=$4, max_open=$5, take_profit_pct=$6, stop_loss_pct=$7, min_score=$8,
        top20_active=$9, top20_every_hours=$10, top20_usd=$11, top20_tp_pct=$12, top20_refreshed_at = CASE WHEN $13 THEN NULL ELSE allsee_settings.top20_refreshed_at END, next_run_at=now(), updated_at=now() RETURNING *`,
    [userId, n.active, n.budget, n.trade, n.max, n.tp, n.sl, n.min, t20.on, t20.every, t20.usd, t20.tp, turningOn]).then(async (row: any) => {
      if (p.topCoins !== undefined || p.topStocks !== undefined) {
        // New counts: pick the new list on the next round.
        row = await one<any>(`UPDATE allsee_settings SET top_coins=COALESCE($2, top_coins), top_stocks=COALESCE($3, top_stocks), top20_refreshed_at=NULL, next_run_at=now() WHERE user_id=$1 AND instance=${I()} RETURNING *`,
          [userId, p.topCoins === undefined ? null : Math.max(0, Math.min(50, Math.round(p.topCoins))), p.topStocks === undefined ? null : Math.max(0, Math.min(50, Math.round(p.topStocks)))]);
      }
      if (p.autoBuy === undefined && p.realMoney === undefined && p.loop === undefined && p.markets === undefined && p.everySec === undefined && p.takeProfitUsd === undefined) return row;
      return one<any>(`UPDATE allsee_settings SET auto_buy=COALESCE($2, auto_buy), real_money=COALESCE($3, real_money), loop=COALESCE($4, loop), markets=COALESCE($5, markets),
          every_sec=COALESCE($6, every_sec), take_profit_usd=COALESCE($7, take_profit_usd), next_run_at=now() WHERE user_id=$1 AND instance=${I()} RETURNING *`,
        [userId, p.autoBuy ?? null, p.realMoney ?? null, p.loop ?? null, p.markets ?? null, p.everySec ? Math.max(15, Math.min(86400, Math.round(p.everySec))) : null, p.takeProfitUsd === undefined ? null : Math.max(0, p.takeProfitUsd)]);
    });
}

/** Jump in: per-holding re-buy amount for scan holdings on loop (their next buy uses it). */
export async function setLoopSizes(userId: string, sizes: Record<string, number>) {
  for (const [id, usd] of Object.entries(sizes))
    if (usd >= 1) await q(`UPDATE allsee_trades SET size_usd=$3 WHERE id=$1 AND user_id=$2 AND instance=${I()} AND status='open' AND kind <> 'top20'`, [id, userId, Math.min(1e7, usd)]);
}

async function weights(userId: string): Promise<Record<string, number>> {
  const rows = await q<any>("SELECT signal, weight FROM allsee_weights WHERE user_id=$1", [userId]).catch(() => []);
  return Object.fromEntries(rows.map((r) => [r.signal, Number(r.weight)]));
}

/** Everything AllSee looks at, merged per coin/stock. */
/**
 * Coins/stocks whose price right now looks broken, by the same rules the order engine uses to refuse a buy
 * (crypto 200×+ away from its 24h typical price; stocks 20×+ away from last week's). AllSee leaves them out and
 * buys the next good one instead of trying (and failing) the same broken one again and again.
 */
export async function brokenPrices(assetIds: string[]): Promise<Set<string>> {
  if (!assetIds.length) return new Set();
  const rows = await q<any>(`SELECT a.id FROM assets a
      LEFT JOIN LATERAL (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m, count(*)::int AS n FROM price_bars b
                          WHERE b.asset_id=a.id AND b.timeframe='5m' AND b.ts > now() - interval '24 hours' AND b.ts < now() - interval '10 minutes') d ON a.asset_class='crypto'
      LEFT JOIN LATERAL (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m FROM price_bars b
                          WHERE b.asset_id=a.id AND b.timeframe='1h' AND b.ts > now() - interval '7 days' AND b.ts < now() - interval '1 day') w ON a.asset_class IN ('stock','etf')
     WHERE a.id = ANY($1::uuid[]) AND a.last_price > 0 AND (
       (d.n >= 6 AND d.m > 0 AND (a.last_price / d.m > 200 OR a.last_price / d.m < 0.005)) OR
       (w.m > 0 AND (a.last_price / w.m >= 20 OR a.last_price / w.m <= 0.05)))`, [assetIds]).catch(() => []);
  return new Set(rows.map((r) => r.id));
}

export async function scan(userId: string): Promise<Cand[]> {
  const by = new Map<string, Cand>();
  const add = (a: any, s: Sig) => {
    if (!a?.id || !(Number(a.last_price) > 0)) return;
    const c = by.get(a.id) ?? by.set(a.id, { assetId: a.id, symbol: a.symbol, assetClass: a.asset_class, price: Number(a.last_price), change24h: a.change_24h != null ? Number(a.change_24h) : null, signals: [] }).get(a.id)!;
    const prev = c.signals.find((x) => x.key === s.key);
    if (prev) { prev.strength = Math.max(prev.strength, s.strength); return; }
    c.signals.push(s);
  };
  const FRESH = "a.last_price > 0 AND a.price_updated_at > now() - interval '30 minutes' AND NOT ('demo_data' = ANY(a.risk_flags))";
  const safe = async <T,>(f: () => Promise<T>, d: T) => { try { return await f(); } catch { return d; } };

  // 1) Your own winners.
  const mine = await safe(async () => (await (await import("./trade-updates")).analyzeProfitable(userId)).stats.coins ?? [], [] as any[]);
  for (const c of mine.filter((x: any) => x.wins >= 3 && (x.winRate ?? 0) >= 60 && x.net > 0).slice(0, 15)) {
    const a = await one<any>(`SELECT a.* FROM assets a WHERE upper(a.symbol)=upper($1) AND ${FRESH} ORDER BY a.volume_24h DESC NULLS LAST LIMIT 1`, [c.name]).catch(() => null);
    add(a, { key: "mine_profit", strength: clamp(0.4 + c.winRate / 200 + Math.log10(1 + Math.max(0, c.net)) / 10), note: `You won ${c.winRate}% of ${c.closed} sales (+$${Number(c.net).toFixed(2)})` });
  }
  // 2) Wallets you mimic, buying now.
  const mim = await q<any>(`SELECT a.*, count(*)::int AS n FROM copy_trade_events e JOIN copy_follows f ON f.id=e.follow_id JOIN assets a ON a.id=e.asset_id
      WHERE f.follower_id=$1 AND e.side='buy' AND e.leader_at > now() - interval '2 hours' AND ${FRESH} GROUP BY a.id ORDER BY n DESC LIMIT 20`, [userId]).catch(() => []);
  for (const a of mim) add(a, { key: "mimic_buying", strength: clamp(0.4 + a.n * 0.15), note: `${a.n} buy${a.n === 1 ? "" : "s"} by wallets you mimic (2h)` });
  // 3) Top public wallets (Birdeye net flow / gainers) and the tokens they trade.
  const wallets = await safe(async () => (await (await import("./copy/directory")).gainersForPeriod(userId, "24h")).slice(0, 30), [] as any[]);
  const tok = new Map<string, number>();
  for (const w of wallets) for (const s of (w.tokens ?? []) as string[]) tok.set(String(s).toUpperCase(), (tok.get(String(s).toUpperCase()) ?? 0) + 1);
  for (const [sym, n] of [...tok].filter(([s]) => !["SOL", "USDC", "USDT"].includes(s)).slice(0, 20)) {
    const a = await one<any>(`SELECT a.* FROM assets a WHERE upper(a.symbol)=$1 AND a.venue='solana' AND ${FRESH} ORDER BY a.volume_24h DESC NULLS LAST LIMIT 1`, [sym]).catch(() => null);
    add(a, { key: "top_wallets", strength: clamp(0.35 + n * 0.12), note: `${n} top wallet${n === 1 ? "" : "s"} trading it (24h)` });
  }
  // 4) Other Merod traders buying (counts only).
  const others = await q<any>(`SELECT a.*, count(DISTINCT o.user_id)::int AS n FROM executions x JOIN orders o ON o.id=x.order_id JOIN assets a ON a.id=o.asset_id
      WHERE x.executed_at > now() - interval '2 hours' AND o.side='buy' AND o.user_id <> $1 AND ${FRESH} GROUP BY a.id HAVING count(DISTINCT o.user_id) >= 1 ORDER BY n DESC LIMIT 20`, [userId]).catch(() => []);
  for (const a of others) add(a, { key: "merod_buying", strength: clamp(0.3 + a.n * 0.2), note: `${a.n} other Merod trader${a.n === 1 ? "" : "s"} bought it (2h)` });
  // 5) The whole market: strong, liquid movers (crypto + stocks), skipping wild pumps.
  const movers = await q<any>(`SELECT a.* FROM assets a WHERE ${FRESH} AND a.change_24h BETWEEN 4 AND 200 AND COALESCE(a.volume_24h,0) >= CASE WHEN a.asset_class='crypto' THEN 250000 ELSE 2000000 END
      ORDER BY a.change_24h DESC LIMIT 40`).catch(() => []);
  for (const a of movers) add(a, { key: "momentum", strength: clamp(0.3 + Math.min(Number(a.change_24h), 60) / 100), note: `${Number(a.change_24h) >= 0 ? "+" : ""}${Number(a.change_24h).toFixed(1)}% today on $${Math.round(Number(a.volume_24h ?? 0)).toLocaleString()} volume` });
  // 6) Tomo's lessons (coins its learned sources talk about).
  const { NOT_TICKERS } = await import("./link-learn");
  const syms = await q<any>(`SELECT DISTINCT upper(s) AS s FROM training_materials m, unnest(m.symbols) s WHERE m.user_id=$1 AND m.active AND m.status='learned'`, [userId]).catch(() => []);
  for (const { s } of syms.filter((r) => !NOT_TICKERS.has(r.s)).slice(0, 20)) {
    const a = await one<any>(`SELECT a.* FROM assets a WHERE upper(a.symbol)=$1 AND ${FRESH} ORDER BY a.volume_24h DESC NULLS LAST LIMIT 1`, [s]).catch(() => null);
    add(a, { key: "tomo_lessons", strength: 0.35, note: "Mentioned in what Tomo learned" });
  }

  const w = await weights(userId);
  const st = await getAllSee(userId);
  const want = (c: Cand) => !isLookalike(c.symbol) && (st.markets === "crypto" ? c.assetClass === "crypto" : st.markets === "stocks" ? c.assetClass !== "crypto" : true);
  const out = [...by.values()].filter(want).map((c) => ({ ...c, score: +c.signals.reduce((s, x) => s + (w[x.key] ?? 1) * x.strength, 0).toFixed(3) }));
  const broken = await brokenPrices(out.map((c) => c.assetId));
  return out.filter((c) => !broken.has(c.assetId)).sort((a, b) => b.score! - a.score!);
}

/** After a trade closes: every signal that picked it learns from the result. */
async function learn(userId: string, signals: Sig[], retPct: number) {
  for (const s of signals) {
    const r = await one<any>(`INSERT INTO allsee_weights (user_id, signal, trades, wins, sum_ret) VALUES ($1,$2,1,$3,$4)
        ON CONFLICT (user_id, signal) DO UPDATE SET trades=allsee_weights.trades+1, wins=allsee_weights.wins+$3, sum_ret=allsee_weights.sum_ret+$4, updated_at=now() RETURNING *`,
      [userId, s.key, retPct > 0 ? 1 : 0, retPct]);
    const n = Number(r.trades), win = Number(r.wins) / n, avg = Number(r.sum_ret) / n;
    // Few trades: stay near 1. More trades: winners up to 3×, losers down to 0.2×.
    const conf = Math.min(1, n / 10);
    const weight = clamp(1 + conf * ((win - 0.5) * 2 + avg / 10), 0.2, 3);
    await q("UPDATE allsee_weights SET weight=$3 WHERE user_id=$1 AND signal=$2", [userId, s.key, weight]);
  }
}

/** The top 10 Solana meme coins and top 10 stocks right now: biggest 24h gainers with real volume (wild 100%+ pumps skipped: they usually fall back). */
export async function pickTop20(coins = 10, stocks = 10) {
  const base = "a.last_price > 0 AND a.price_updated_at > now() - interval '30 minutes' AND NOT ('demo_data' = ANY(a.risk_flags)) AND a.change_24h IS NOT NULL AND a.change_24h > 0 AND a.change_24h < 100";
  const memes0 = await q<any>(`SELECT a.id, a.symbol, a.asset_class, a.change_24h FROM assets a WHERE ${base} AND a.venue='solana' AND 'meme' = ANY(a.categories) AND COALESCE(a.volume_24h,0) >= 100000
      ORDER BY a.change_24h DESC LIMIT $1`, [Math.max(0, coins) * 2 + 5]).catch(() => []);
  const stocksR0 = await q<any>(`SELECT a.id, a.symbol, a.asset_class, a.change_24h FROM assets a WHERE ${base} AND a.asset_class IN ('stock','etf') AND COALESCE(a.volume_24h,0) >= 1000000
      ORDER BY a.change_24h DESC LIMIT $1`, [Math.max(0, stocks) * 2 + 5]).catch(() => []);
  // Leave out ones with a broken price right now and take the next ones, so the list is always full of buyable picks.
  const broken = await brokenPrices([...memes0.map((a: any) => a.id), ...stocksR0.map((a: any) => a.id)]);
  const memes = memes0.filter((a: any) => !broken.has(a.id)).slice(0, Math.max(0, coins));
  const stocksR = stocksR0.filter((a: any) => !broken.has(a.id)).slice(0, Math.max(0, stocks));
  return [...memes.map((a) => ({ assetId: a.id, symbol: a.symbol, group: "meme", change24h: Number(a.change_24h) })), ...stocksR.map((a) => ({ assetId: a.id, symbol: a.symbol, group: "stock", change24h: Number(a.change_24h) }))];
}

/** Top 20 loop: refresh the list every N hours; each coin/stock: buy $X → sell at +Y% → buy again. */
async function runTop20(userId: string, s: any, acct: any, place: any, notes: string[]) {
  const ctx = (ref: string, key: string) => ({ userId, source: "allsee" as const, sourceRef: ref, idempotencyKey: key, actor: { type: "system" as const, id: "allsee" }, userConfirmed: true });
  let basket: any[] = Array.isArray(s.top20_basket) ? s.top20_basket : [];
  const due = !s.top20_refreshed_at || Date.now() - new Date(s.top20_refreshed_at).getTime() >= Number(s.top20_every_hours) * 3600_000;
  if (due) {
    basket = await pickTop20(Number(s.top_coins ?? 10), Number(s.top_stocks ?? 10));
    await q(`UPDATE allsee_settings SET top20_basket=$2, top20_refreshed_at=now() WHERE user_id=$1 AND instance=${I()}`, [userId, JSON.stringify(basket)]);
    notes.push(`Top 20 refreshed: ${basket.filter((b) => b.group === "meme").map((b) => b.symbol).join(", ") || "no meme coins"} | ${basket.filter((b) => b.group === "stock").map((b) => b.symbol).join(", ") || "no stocks"}`);
  }
  const usd = Number(s.top20_usd);
  // Buy every coin on the list that has no open lot (the loop: after each sale it buys again).
  const holding = new Set((await q<any>(`SELECT asset_id FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open' AND kind='top20'`, [userId])).map((r) => r.asset_id));
  for (const b of basket) {
    if (holding.has(b.assetId)) continue;
    const t = await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals) VALUES ($1,${I()},$2,$3,'top20',0,$4) RETURNING id`,
      [userId, b.assetId, b.symbol, JSON.stringify([{ key: "momentum", strength: 1, note: `Top 10 ${b.group === "meme" ? "Solana meme coin" : "stock"} (+${b.change24h.toFixed(1)}% in 24h)` }])]);
    const r = await placeAllSeeBuy(userId, s, b.assetId, usd, t!.id);
    if (r.ok) notes.push(`Top 20: bought $${usd} of ${b.symbol}${r.paper ? " (paper: real money couldn't buy)" : s.real_money ? " (real money)" : ""}`);
  }
}

/** Buy one candidate for AllSee (paper, or real money when switched on: your live account for that coin/stock). */
export async function buyFor(userId: string, s: any, c: { assetId: string; symbol: string; score?: number; signals?: Sig[] }, usd: number, kind = "scan") {
  const t = await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals) VALUES ($1,${I()},$2,$3,$4,$5,$6) RETURNING id`, [userId, c.assetId, c.symbol, kind, c.score ?? 0, JSON.stringify(c.signals ?? [])]);
  return placeAllSeeBuy(userId, s, c.assetId, usd, t!.id);
}

/**
 * Place an AllSee buy so it isn't skipped. Real money (after Jump in) first; if the real account can't do it (no wallet,
 * no money, coin not supported there), it buys on paper instead and notes why, rather than skipping the purchase.
 * A real order waiting for your approval stays as it is.
 */
export async function placeAllSeeBuy(userId: string, s: any, assetId: string, usd: number, tradeId: number) {
  const { place, liveAccountFor } = await import("./engine/engine");
  const ctx = (key: string, real: boolean) => ({ userId, source: "allsee", sourceRef: String(tradeId), idempotencyKey: key, actor: { type: "system", id: "allsee" }, userConfirmed: !real, fundingScope: `allsee:${I()}` } as any);
  const intent = (accountId: string) => ({ asset: { assetId }, side: "buy", orderType: "market", notionalUsd: +usd.toFixed(2), timeInForce: "gtc", accountId } as any);
  const filled = async (order: any, note: string | null) => {
    await q("UPDATE allsee_trades SET buy_order_id=$2, entry_px=$3, qty=$4, note=$5 WHERE id=$1", [tradeId, order.id, Number(order.avg_fill_price), Number(order.filled_quantity), note]);
    return { ok: true as const, id: tradeId, paper: !!note && /^paper:/.test(note), note };
  };
  let realWhy: string | null = null;
  try {
    if (s.real_money) {
      try {
        const live = await liveAccountFor(userId, assetId);
        // Check first (no order is created): a real buy that can't happen (no money / no provider) goes straight to paper.
        const { preview } = await import("./engine/engine");
        const plan: any = await preview(intent(live.id), ctx(`allsee:${tradeId}:check`, true)).catch((e: any) => ({ decision: "rejected", decisionReason: e?.message ?? String(e) }));
        if (plan.decision === "rejected") throw new Error(String(plan.decisionReason ?? "real money can't buy this"));
        const { order } = await place(intent(live.id), ctx(`allsee:${tradeId}:buy`, true));
        if (["filled", "partially_filled"].includes(order.status)) return await filled(order, null);
        if (order.status === "pending_approval") {
          const why = "Waiting for your approval (Portfolio → Orders)";
          await q("UPDATE allsee_trades SET status='failed', close_reason=$2, closed_at=now() WHERE id=$1", [tradeId, why]);
          return { ok: false as const, why };
        }
        realWhy = String(order.status_reason ?? order.status);
      } catch (e: any) { realWhy = String(e?.message ?? e); }
    }
    const paper = await accountFor(userId);
    if (!paper) throw new Error("No paper account");
    // No skipping because of the wallet: a wallet that can't cover the whole buy pays for a smaller one; a (nearly) empty
    // one (less than $5 or a quarter of the buy) lets main cash pay this time. Either way it's written in the trade's note.
    let payUsd = usd, walletNote: string | null = null, useWallet = true;
    {
      const { getChoice, marketOf } = await import("./funding");
      const cls = (await one<any>("SELECT asset_class FROM assets WHERE id=$1", [assetId]))?.asset_class ?? "crypto";
      const ch = await getChoice(userId, `allsee:${I()}`, marketOf(cls)).catch(() => undefined);
      if (ch && ch.balance < usd * 1.03 + 0.5) {
        const fit = Math.floor((ch.balance / 1.03 - 0.25) * 100) / 100;
        if (fit >= Math.min(5, usd) && fit >= usd * 0.25) { payUsd = fit; walletNote = `smaller buy: ${ch.name} had $${ch.balance.toFixed(2)}`; }
        else { useWallet = false; walletNote = `paid from main cash: ${ch.name} was empty ($${ch.balance.toFixed(2)} left)`; }
      }
    }
    const pctx = { ...ctx(`allsee:${tradeId}:buy${realWhy ? ":paper" : ""}`, false), ...(useWallet ? {} : { fundingScope: "none" }) };
    const { order } = await place({ ...intent(paper.id), notionalUsd: +payUsd.toFixed(2) }, pctx);
    const notes = [realWhy ? `paper: real money couldn't buy (${realWhy.slice(0, 120)})` : null, walletNote].filter(Boolean).join("; ");
    if (["filled", "partially_filled"].includes(order.status)) return await filled(order, notes || null);
    const why = String(order.status_reason ?? order.status);
    await q("UPDATE allsee_trades SET status='failed', close_reason=$2, closed_at=now() WHERE id=$1", [tradeId, why.slice(0, 200)]);
    return { ok: false as const, why };
  } catch (e: any) {
    await q("UPDATE allsee_trades SET status='failed', close_reason=$2, closed_at=now() WHERE id=$1", [tradeId, String(e?.message ?? e).slice(0, 200)]);
    return { ok: false as const, why: String(e?.message ?? e) };
  }
}

/** "Sell at +X%" on one holding (its own take-profit; 0 / empty = AllSee's normal take-profit). */
export async function setTargetPct(userId: string, tradeId: number, pct: number | null) {
  const r = await one<any>("UPDATE allsee_trades SET target_pct=$3 WHERE id=$1 AND user_id=$2 AND status='open' RETURNING symbol", [tradeId, userId, pct && pct > 0 ? pct : null]);
  if (!r) throw new Error("That holding isn't open any more");
  return pct && pct > 0 ? `${r.symbol} sells at +${pct}%` : `${r.symbol}: uses AllSee's normal take-profit again`;
}

/** "Sell at $X" on one holding (0 / empty clears it). */
export async function setTargetPrice(userId: string, tradeId: number, price: number | null) {
  const r = await one<any>("UPDATE allsee_trades SET target_price=$3 WHERE id=$1 AND user_id=$2 AND status='open' RETURNING symbol", [tradeId, userId, price && price > 0 ? price : null]);
  if (!r) throw new Error("That holding isn't open any more");
  return price && price > 0 ? `${r.symbol} sells when it reaches $${price}` : `${r.symbol}: sell price cleared`;
}

/** The Buy button on a candidate: buys it now at AllSee's "each buy" size (paper or real money, as set). */
export type TradeOpts = { usd?: number | null; targetPct?: number | null; targetUsd?: number | null; loop?: boolean; /** loop for this many minutes (null = forever) */ loopMinutes?: number | null; /** keep an existing deadline when re-buying */ loopUntil?: string | null };
/** The Buy button: buy one coin/stock now, with its own size, sell-at % and/or $ profit, and loop (buy again after it sells). */
export async function buyNow(userId: string, assetId: string, o: TradeOpts = {}) {
  const s = await getAllSee(userId);
  const a = await one<any>("SELECT id, symbol FROM assets WHERE id=$1", [assetId]);
  if (!a) throw new Error("Not found");
  const top = (s.last_scan?.top ?? []).find((c: any) => c.assetId === assetId);
  const usd = Number(o.usd) > 0 ? Number(o.usd) : Number(s.trade_usd);
  const r = await buyFor(userId, s, { assetId, symbol: a.symbol, score: top?.score ?? 0, signals: top?.signals ?? [] }, usd);
  if (!r.ok) return `Couldn't buy ${a.symbol}: ${r.why}`;
  const until = o.loopUntil ?? (o.loop && Number(o.loopMinutes) > 0 ? new Date(Date.now() + Number(o.loopMinutes) * 60_000).toISOString() : null);
  await q("UPDATE allsee_trades SET size_usd=$2, target_pct=$3, target_usd=$4, loop=$5, loop_until=$6 WHERE id=$1",
    [r.id, usd, Number(o.targetPct) > 0 ? Number(o.targetPct) : null, Number(o.targetUsd) > 0 ? Number(o.targetUsd) : null, !!o.loop, o.loop ? until : null]);
  const sellAt = [Number(o.targetPct) > 0 ? `+${o.targetPct}%` : null, Number(o.targetUsd) > 0 ? `$${o.targetUsd} profit` : null].filter(Boolean).join(" or ") || `+${Number(s.take_profit_pct)}%`;
  return `Bought $${usd.toFixed(2)} of ${a.symbol} (${s.real_money ? "real money" : "paper"}). Sells at ${sellAt}${o.loop ? `, then buys it again (loop${until ? ` until ${new Date(until).toUTCString().slice(5, 22)} UTC` : ""})` : ""}.`;
}

/**
 * Master switches at the bottom of AllSee.
 *   automate – AllSee on + auto-buy + Top 20 loop on (with your current settings), or all of them off.
 *   loop     – loop on everywhere: the scan's loop setting and every open holding (each buys again after it sells), or off.
 */
export async function masterSwitch(userId: string, which: "automate" | "loop", on: boolean) {
  if (which === "automate") {
    await setAllSee(userId, on ? { active: true, autoBuy: true, top20Active: true } : { active: false, top20Active: false });
    return on ? "Automate ON: AllSee scans and buys on its own and the Top 20 loop runs, with your current settings." : "Automate OFF: AllSee and the Top 20 loop are off. Open holdings still sell at their targets.";
  }
  await setAllSee(userId, { loop: on });
  const n = (await q<any>(`UPDATE allsee_trades SET loop=$2 WHERE user_id=$1 AND instance=${I()} AND status='open' AND kind='scan' RETURNING 1`, [userId, on])).length;
  return on ? `Loop ON everywhere: the scan buys coins again after selling, and ${n} open holding${n === 1 ? "" : "s"} will buy again after they sell (the Top 20 always loops).`
    : `Loop OFF: each coin is traded once a day at most, and ${n} open holding${n === 1 ? "" : "s"} won't buy again after selling.`;
}

/** Change a holding's options: sell at $ profit, loop on/off. */
export async function setTradeOptions(userId: string, tradeId: number, o: { targetUsd?: number | null; loop?: boolean; loopMinutes?: number | null }) {
  const until = o.loopMinutes === undefined ? undefined : Number(o.loopMinutes) > 0 ? new Date(Date.now() + Number(o.loopMinutes) * 60_000).toISOString() : null;
  const r = await one<any>(`UPDATE allsee_trades SET target_usd = CASE WHEN $3::boolean THEN $4 ELSE target_usd END, loop = COALESCE($5, loop),
        loop_until = CASE WHEN $6::boolean THEN $7::timestamptz ELSE loop_until END
      WHERE id=$1 AND user_id=$2 AND status='open' RETURNING symbol, loop, target_usd, loop_until`,
    [tradeId, userId, o.targetUsd !== undefined, o.targetUsd && o.targetUsd > 0 ? o.targetUsd : null, o.loop ?? null, until !== undefined, until ?? null]);
  if (!r) throw new Error("That holding isn't open any more");
  return `${r.symbol}: ${r.target_usd ? `sells at $${Number(r.target_usd)} profit` : "no $ target"} · loop ${r.loop ? `on${r.loop_until ? ` until ${new Date(r.loop_until).toUTCString().slice(5, 22)} UTC` : " (forever)"}` : "off"}`;
}

async function accountFor(userId: string) {
  return one<any>("SELECT id, kind FROM trading_accounts WHERE user_id=$1 AND kind='paper' ORDER BY created_at LIMIT 1", [userId]);
}

/** One AllSee round: manage open trades (take-profit / stop-loss), learn from closed ones, then buy the best new setups. */
export async function runAllSee(userId: string, o?: { manual?: boolean }) {
  const s0 = await getAllSee(userId);
  // Manual scan: one full round (scan, buy the strong setups, sell what hit its target) per press, even while AllSee is off.
  const s = o?.manual ? { ...s0, active: true } : s0;
  const acct = await accountFor(userId);
  if (!acct) return { skipped: "no account" };
  const { place } = await import("./engine/engine");
  const notes: string[] = [];
  // Sell pass: every open AllSee lot (Scan and Top loop) sells at its target, whether or not AllSee / the Top loop is on.
  await sellPass(userId, s, acct, notes).catch((e) => notes.push(`Sell check error: ${e?.message ?? e}`));
  if (!s.active && !s.top20_active) {
    await q(`UPDATE allsee_settings SET last_run_at=now() WHERE user_id=$1 AND instance=${I()}`, [userId]);
    if (notes.length) { const { publish } = await import("./realtime"); await publish(`user:${userId}`, "allsee", { notes }).catch(() => {}); return { notes, seen: 0 }; }
    return { skipped: "off", notes };
  }
  if (s.top20_active) await runTop20(userId, s, acct, place, notes).catch((e) => notes.push(`Top loop error: ${e?.message ?? e}`));
  if (!s.active) {
    if (notes.length) { const { publish } = await import("./realtime"); await publish(`user:${userId}`, "allsee", { notes }).catch(() => {}); }
    await q(`UPDATE allsee_settings SET last_run_at=now() WHERE user_id=$1 AND instance=${I()}`, [userId]);
    return { notes, seen: 0 };
  }

  // New setups.
  const cands = await scan(userId);
  const stillOpen = await q<any>(`SELECT asset_id, entry_px, qty FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open' AND kind='scan'`, [userId]);
  const inPlay = stillOpen.reduce((a, t) => a + Number(t.entry_px ?? 0) * Number(t.qty ?? 0), 0);
  // No cap on how many at once or on total money in play: "each buy" and your cash decide (the engine refuses a buy you can't afford).
  void inPlay;
  let slots = Number.POSITIVE_INFINITY, room = Number.POSITIVE_INFINITY;
  const held = new Set(stillOpen.map((t) => t.asset_id));
  // Loop off: a coin/stock AllSee already traded in the last 24h isn't bought again.
  const recent = s.loop === false ? new Set((await q<any>(`SELECT DISTINCT asset_id FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND kind='scan' AND status='closed' AND closed_at > now() - interval '24 hours'`, [userId])).map((r) => r.asset_id)) : new Set<string>();
  for (const c of s.auto_buy === false ? [] : cands) {
    if (slots <= 0 || room < Math.min(Number(s.trade_usd), 1)) break;
    if (held.has(c.assetId) || recent.has(c.assetId) || c.score! < Number(s.min_score) || c.signals.length < 2) continue;
    const usd = Math.min(Number(s.trade_usd), room);
    const r = await buyFor(userId, s, c, usd);
    if (r.ok) { slots--; room -= usd; held.add(c.assetId); notes.push(`Bought $${usd.toFixed(2)} of ${c.symbol}${s.real_money ? " (real money)" : ""} (score ${c.score}: ${c.signals.map((x) => SIGNAL_LABEL[x.key]).join(", ")})`); }
    else if (s.real_money) notes.push(`Couldn't buy ${c.symbol}: ${r.why}`);
  }

  const scanView = { at: new Date().toISOString(), seen: cands.length, top: cands.slice(0, 20).map((c) => ({ symbol: c.symbol, assetId: c.assetId, assetClass: c.assetClass, price: c.price, change24h: c.change24h, score: c.score, signals: c.signals })), notes };
  await q(`UPDATE allsee_settings SET last_scan=$2, last_run_at=now() WHERE user_id=$1 AND instance=${I()}`, [userId, JSON.stringify(scanView)]);
  if (notes.length) {
    const { publish } = await import("./realtime");
    await publish(`user:${userId}`, "allsee", { notes }).catch(() => {});
    const news = notes.filter((n) => /bought|couldn't|error|Real money|Loop for/i.test(n) && !/^(Top loop: )?Sold/i.test(n));
    if (news.length) void import("./push").then(({ sendPush }) => sendPush(userId, "allsee", `AllSee${I() > 1 ? ` ${I()}` : ""}: ${news[0].slice(0, 90)}`, news.slice(1, 4).join(" · "), "/allsee")).catch(() => {});
  }
  return { notes, seen: cands.length };
}

/** Worker: every active AllSee that's due. */
export async function runDueAllSee() {
  // A Top 20 refresh shorter than the scan interval runs AllSee that often too.
  const due = await q<any>(`UPDATE allsee_settings SET next_run_at = now() + make_interval(secs => CASE WHEN top20_active THEN LEAST(every_sec, GREATEST(15, top20_every_hours * 3600))::int ELSE every_sec END)
      WHERE (active OR top20_active OR EXISTS (SELECT 1 FROM allsee_trades t WHERE t.user_id = allsee_settings.user_id AND t.instance = allsee_settings.instance AND t.status='open')) AND next_run_at <= now() RETURNING user_id, instance`).catch(() => []);
  for (const d of due) await withAllSee(d.instance, () => runAllSee(d.user_id)).catch((e) => console.error("[allsee]", d.user_id, d.instance, e?.message));
  return due.length;
}

/** The AllSee page: settings, what it sees, its trades, its P&L and what it learned. */
export async function allSeeView(userId: string) {
  const [s, open, closed, w, stats] = await Promise.all([
    getAllSee(userId),
    q<any>(`SELECT t.*, a.last_price FROM allsee_trades t JOIN assets a ON a.id=t.asset_id WHERE t.user_id=$1 AND t.instance=${I()} AND t.status='open' ORDER BY t.opened_at DESC`, [userId]),
    q<any>(`SELECT * FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status <> 'open' ORDER BY COALESCE(closed_at, opened_at) DESC LIMIT 40`, [userId]),
    q<any>("SELECT * FROM allsee_weights WHERE user_id=$1 ORDER BY weight DESC", [userId]),
    one<any>(`SELECT ${["24 hours", "7 days", "100 years"].map((iv, i) => `COALESCE(SUM(pnl) FILTER (WHERE closed_at > now() - interval '${iv}'),0) AS p${i},
        COUNT(*) FILTER (WHERE closed_at > now() - interval '${iv}' AND pnl > 0)::int AS w${i}, COUNT(*) FILTER (WHERE closed_at > now() - interval '${iv}')::int AS n${i}`).join(",")}
      FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='closed'`, [userId]),
  ]);
  const frames = ["24h", "7d", "all"].map((label, i) => ({ label, profit: Number(stats?.[`p${i}`] ?? 0), wins: stats?.[`w${i}`] ?? 0, closed: stats?.[`n${i}`] ?? 0 }));
  return { instance: I(), settings: s, open, closed, weights: w.map((x) => ({ ...x, label: SIGNAL_LABEL[x.signal as SignalKey] ?? x.signal })), frames, labels: SIGNAL_LABEL };
}

/** % change of each coin/stock over any window (from Merod's recorded prices): now vs the last price at or before `secs` ago. */
export async function priceChanges(assetIds: string[], secs: number) {
  if (!assetIds.length) return {} as Record<string, number | null>;
  const s = Math.max(60, Math.min(Math.round(secs), 120 * 86400));
  const rows = await q<any>(
    `SELECT a.id, a.last_price, (SELECT b.close FROM price_bars b WHERE b.asset_id=a.id AND b.ts <= now() - make_interval(secs => $2) AND b.ts > now() - make_interval(secs => $2) - make_interval(secs => GREATEST(3600, $2 / 4))
                              ORDER BY b.ts DESC LIMIT 1) AS was
       FROM assets a WHERE a.id = ANY($1::uuid[])`, [assetIds, s]);
  return Object.fromEntries(rows.map((r) => [r.id, Number(r.was) > 0 && Number(r.last_price) > 0 ? ((Number(r.last_price) - Number(r.was)) / Number(r.was)) * 100 : null])) as Record<string, number | null>;
}

/** Rescan now: refresh what AllSee sees (every profitable / strong stock and coin) without buying anything. */
/**
 * Revamp: apply the settings you just changed to everything AllSee is already doing, and run it all again now.
 *  • loop holdings from the scan re-buy at the new "each buy" amount;
 *  • the Top loop list is picked again now (new counts / refresh window), and anything missing is bought at the new amount;
 *  • every holding is checked against the new sell targets right away (your profit-only rule still applies);
 *  • Top loop holdings that dropped off the new list still sell at their target, then aren't bought again.
 * Nothing is sold at a loss to make this happen.
 */
export async function revampAllSee(userId: string) {
  const s = await getAllSee(userId);
  const resized = await q<any>(`UPDATE allsee_trades SET size_usd=$2 WHERE user_id=$1 AND instance=${I()} AND status='open' AND kind <> 'top20' AND loop AND COALESCE(size_usd,0) <> $2 RETURNING id`, [userId, Number(s.trade_usd)]);
  const before = new Set((Array.isArray(s.top20_basket) ? s.top20_basket : []).map((b: any) => b.assetId));
  await q(`UPDATE allsee_settings SET top20_refreshed_at=NULL, next_run_at=now() WHERE user_id=$1 AND instance=${I()}`, [userId]);
  const run: any = await runAllSee(userId);
  const after = await getAllSee(userId);
  const basket: any[] = Array.isArray(after.top20_basket) ? after.top20_basket : [];
  const now = new Set(basket.map((b) => b.assetId));
  const dropped = (await q<any>(`SELECT symbol, asset_id FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open' AND kind='top20'`, [userId])).filter((t) => s.top20_active && !now.has(t.asset_id));
  const notes: string[] = run?.notes ?? [];
  const bought = notes.filter((n) => /Bought|bought \$/.test(n)).length, sold = notes.filter((n) => /\b[Ss]old\b/.test(n) && !/Couldn't/.test(n)).length;
  const added = basket.filter((b) => !before.has(b.assetId)).length;
  const parts = [
    `Revamped with your new settings and ran it all again now.`,
    s.top20_active ? `Top loop: picked ${basket.length} again (${added} new) at $${Number(s.top20_usd)} each, selling at +${Number(s.top20_tp_pct)}%.` : "Top loop is off, so its list wasn't re-picked.",
    `Scan: ${s.active ? `on, $${Number(s.trade_usd)} each, selling at +${Number(s.take_profit_pct)}%` : "off"}${resized.length ? `; ${resized.length} looping holding${resized.length === 1 ? "" : "s"} will re-buy at $${Number(s.trade_usd)}` : ""}.`,
    `This round: ${bought} bought, ${sold} sold.`,
    dropped.length ? `${dropped.length} Top loop holding${dropped.length === 1 ? "" : "s"} (${dropped.slice(0, 6).map((d) => d.symbol).join(", ")}${dropped.length > 6 ? "…" : ""}) dropped off the new list: they still sell at their target, then aren't bought again.` : "",
    "Nothing was sold at a loss to do this.",
  ].filter(Boolean);
  return parts.join(" ");
}

export async function rescanOnly(userId: string) {
  const cands = await scan(userId);
  const prev = (await getAllSee(userId)).last_scan ?? {};
  const view = { at: new Date().toISOString(), seen: cands.length, top: cands.slice(0, 20).map((c) => ({ symbol: c.symbol, assetId: c.assetId, assetClass: c.assetClass, price: c.price, change24h: c.change24h, score: c.score, signals: c.signals })), notes: prev.notes ?? [] };
  await q(`INSERT INTO allsee_settings (user_id, instance, last_scan) VALUES ($1,${I()},$2) ON CONFLICT (user_id, instance) DO UPDATE SET last_scan=$2`, [userId, JSON.stringify(view)]);
  return cands.length;
}

/** A sell for this AllSee trade that is still working (not filled / refused / cancelled yet). */
async function sellWorking(tradeId: number) {
  return !!(await one<any>("SELECT 1 FROM orders WHERE source='allsee' AND source_ref=$1 AND side='sell' AND status IN ('validated','submitted','partially_filled','pending_approval','unknown') LIMIT 1", [String(tradeId)]));
}
/** A new order key for each sell attempt, so a refused sell is never replayed. */
async function sellKey(tradeId: number) {
  const n = (await one<any>("SELECT count(*)::int AS n FROM orders WHERE source='allsee' AND source_ref=$1 AND side='sell'", [String(tradeId)]))?.n ?? 0;
  return n ? `allsee:${tradeId}:sell:${n + 1}` : `allsee:${tradeId}:sell`;
}

/** Sell these AllSee holdings right now (works whether AllSee is on or off). Returns what sold and why anything didn't. */
export async function sellTradesNow(userId: string, tradeIds: number[], why = "You pressed sell", o?: { userSell?: boolean }) {
  const acct = await accountFor(userId);
  const sold: { symbol: string; pnl: number }[] = [], notSold: { symbol: string; reason: string }[] = [];
  const rows = await q<any>("SELECT t.*, a.last_price FROM allsee_trades t JOIN assets a ON a.id=t.asset_id WHERE t.user_id=$1 AND t.status='open' AND t.id = ANY($2::bigint[])", [userId, tradeIds]);
  for (const t of rows) {
    try {
      const r = await sellOne(userId, t, acct?.id ?? null, why, o);
      if (r.status === "sold") sold.push({ symbol: t.symbol, pnl: r.pnl }); else notSold.push({ symbol: t.symbol, reason: r.reason });
    } catch (e: any) { notSold.push({ symbol: t.symbol, reason: e?.message ?? String(e) }); }
  }
  return { sold, notSold };
}

/** Which target (if any) this open lot has reached. Your own per-holding targets win; otherwise the Top loop's % or AllSee's take-profit / $ profit / stop-loss. */
export function sellSignal(t: any, s: any): string | null {
  const px = Number(t.last_price), entry = Number(t.entry_px);
  if (!(px > 0 && entry > 0)) return null;
  const g = ((px - entry) / entry) * 100, usdGain = (px - entry) * Number(t.qty ?? 0);
  if (Number(t.target_price ?? 0) > 0 && px >= Number(t.target_price)) return `Reached your sell price $${Number(t.target_price)}`;
  const myPct = t.target_pct != null && Number(t.target_pct) > 0, myUsd = Number(t.target_usd ?? 0) > 0;
  if (myPct || myUsd) {
    if (myPct && g >= Number(t.target_pct)) return `Reached your +${Number(t.target_pct)}% for this holding`;
    if (myUsd && usdGain >= Number(t.target_usd)) return `Reached your $${Number(t.target_usd)} profit for this holding`;
  } else if (t.kind === "top20") {
    if (g >= Number(s.top20_tp_pct ?? 0.02)) return `Top loop: sold at +${g.toFixed(3)}%`;
  } else {
    if (g >= Number(s.take_profit_pct)) return `Take-profit (+${g.toFixed(2)}%)`;
    if (Number(s.take_profit_usd ?? 0) > 0 && usdGain >= Number(s.take_profit_usd)) return `Profit reached $${usdGain.toFixed(2)} (target $${Number(s.take_profit_usd)})`;
  }
  if (t.kind !== "top20" && Number(s.stop_loss_pct) > 0 && g <= -Number(s.stop_loss_pct)) return `Stop-loss (${g.toFixed(2)}%)`;
  return null;
}

/**
 * Sell one AllSee lot now. Checks first (no order is placed when it would be refused, e.g. held by your profit-only rule
 * until the price covers fees), so a waiting sale doesn't pile up refused orders; the reason is kept on the lot.
 */
async function sellOne(userId: string, t: any, fallbackAcct: string | null, why: string, o?: { userSell?: boolean }) {
  const { place, preview } = await import("./engine/engine");
  const entry = Number(t.entry_px);
  const tAcct = (await one<any>("SELECT account_id FROM orders WHERE id=$1", [t.buy_order_id]))?.account_id ?? fallbackAcct;
  if (!tAcct) return { status: "held" as const, reason: "no trading account" };
  const pos = await one<any>("SELECT quantity FROM positions WHERE account_id=$1 AND asset_id=$2", [tAcct, t.asset_id]);
  const qty = Math.min(Number(t.qty ?? 0), Number(pos?.quantity ?? 0));
  if (!(qty > 0)) { await q("UPDATE allsee_trades SET status='closed', closed_at=now(), close_reason='Already sold elsewhere', pnl=0, pnl_pct=0 WHERE id=$1", [t.id]); return { status: "gone" as const, reason: "already sold elsewhere" }; }
  if (await sellWorking(t.id)) return { status: "held" as const, reason: "a sell is already working" };
  const intent = { asset: { assetId: t.asset_id }, side: "sell", orderType: "market", quantity: qty, timeInForce: "gtc", accountId: tAcct } as any;
  // "Sell everything": you pressed it, so it counts as your own sell (the profit-only rule warns instead of holding).
  const ctx = (key: string) => ({ userId, source: "allsee", sourceRef: String(t.id), idempotencyKey: key, actor: o?.userSell ? { type: "user", id: userId } : { type: "system", id: "allsee" }, userConfirmed: true, userSell: !!o?.userSell } as any);
  const plan: any = await preview(intent, ctx(`allsee:${t.id}:check`)).catch((e: any) => ({ decision: "rejected", decisionReason: e?.message ?? String(e) }));
  if (plan.decision === "rejected") {
    const reason = String(plan.decisionReason ?? "refused").slice(0, 300);
    await q("UPDATE allsee_trades SET wait_reason=$2 WHERE id=$1", [t.id, reason]);
    return { status: "held" as const, reason };
  }
  const { order } = await place(intent, ctx(await sellKey(t.id)));
  if (!["filled", "partially_filled"].includes(order.status)) {
    const reason = order.status === "pending_approval" ? "waiting for your approval (Portfolio → Orders)" : String(order.status_reason || order.status);
    await q("UPDATE allsee_trades SET wait_reason=$2 WHERE id=$1", [t.id, reason.slice(0, 300)]);
    return { status: "held" as const, reason };
  }
  const pnl = Number(order.realized_pnl ?? 0), exit = Number(order.avg_fill_price), ret = entry > 0 ? ((exit - entry) / entry) * 100 : 0;
  await q("UPDATE allsee_trades SET status='closed', sell_order_id=$2, exit_px=$3, pnl=$4, pnl_pct=$5, closed_at=now(), close_reason=$6, wait_reason=NULL WHERE id=$1", [t.id, order.id, exit, pnl, ret, why]);
  await learn(userId, t.signals ?? [], ret).catch(() => null);
  return { status: "sold" as const, pnl, ret };
}

/** Every open lot: sell what reached its target; loop holdings buy again right after. */
async function sellPass(userId: string, s: any, acct: any, notes: string[]) {
  const open = await q<any>(`SELECT t.*, a.last_price FROM allsee_trades t JOIN assets a ON a.id=t.asset_id WHERE t.user_id=$1 AND t.instance=${I()} AND t.status='open' AND t.entry_px > 0`, [userId]);
  for (const t of open) {
    const why = sellSignal(t, s);
    if (!why) { if (t.wait_reason) await q("UPDATE allsee_trades SET wait_reason=NULL WHERE id=$1", [t.id]); continue; }
    const r = await sellOne(userId, t, acct?.id ?? null, why);
    if (r.status !== "sold") continue;
    notes.push(`${t.kind === "top20" ? "Top loop: s" : "S"}old ${t.symbol} ${r.pnl >= 0 ? "+" : "−"}$${Math.abs(r.pnl).toFixed(2)}`);
    // Scan holdings with Loop on buy again with the same size and targets (Top loop lots re-buy from the list).
    if (t.kind !== "top20" && t.loop) {
      if (t.loop_until && new Date(t.loop_until).getTime() <= Date.now()) notes.push(`Loop for ${t.symbol} ended (its time ran out), so it isn't bought again`);
      else {
        const again = await buyNow(userId, t.asset_id, { usd: Number(t.size_usd) || Number(s.trade_usd), targetPct: t.target_pct != null ? Number(t.target_pct) : null, targetUsd: t.target_usd != null ? Number(t.target_usd) : null, loop: true, loopUntil: t.loop_until ? new Date(t.loop_until).toISOString() : null }).catch((e: any) => `Couldn't buy ${t.symbol} again: ${e.message}`);
        notes.push(`Loop: ${again}`);
      }
    }
  }
}

/** All of this user's AllSees (one per tab), with on/off, holdings and sold profit. */
export async function listAllSees(userId: string) {
  const rows = await q<any>(`SELECT s.instance, s.name, s.active, s.top20_active, s.real_money,
      (SELECT count(*)::int FROM allsee_trades t WHERE t.user_id=s.user_id AND t.instance=s.instance AND t.status='open') AS open,
      (SELECT COALESCE(SUM(pnl),0) FROM allsee_trades t WHERE t.user_id=s.user_id AND t.instance=s.instance AND t.status='closed') AS profit
    FROM allsee_settings s WHERE s.user_id=$1 ORDER BY s.instance`, [userId]);
  const list = rows.map((r) => ({ instance: r.instance, name: r.name || (r.instance === 1 ? "AllSee" : `AllSee ${r.instance}`), active: !!r.active, top: !!r.top20_active, real: !!r.real_money, open: r.open, profit: Number(r.profit) }));
  return list.length ? list : [{ instance: 1, name: "AllSee", active: false, top: false, real: false, open: 0, profit: 0 }];
}
/** A new AllSee (new tab): its own settings, starts off, paper money. */
export async function createAllSee(userId: string, name?: string | null) {
  const n = await one<any>("SELECT COALESCE(MAX(instance),1) + 1 AS n, count(*)::int AS c FROM allsee_settings WHERE user_id=$1", [userId]);
  if (Number(n?.c ?? 0) >= 20) throw new Error("You can have up to 20 AllSees.");
  // Make sure the first one exists too, so it keeps its tab.
  await q("INSERT INTO allsee_settings (user_id, instance) VALUES ($1,1) ON CONFLICT DO NOTHING", [userId]);
  const inst = Math.max(2, Number(n?.n ?? 2));
  await q("INSERT INTO allsee_settings (user_id, instance, name) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [userId, inst, (name ?? "").trim().slice(0, 40) || null]);
  return inst;
}
export async function renameAllSee(userId: string, inst: number, name: string) {
  await q("INSERT INTO allsee_settings (user_id, instance, name) VALUES ($1,$2,$3) ON CONFLICT (user_id, instance) DO UPDATE SET name=$3", [userId, inst, name.trim().slice(0, 40) || null]);
}
/** Remove an AllSee tab: only when it holds nothing (sell or move its holdings first). The first AllSee always stays. */
export async function removeAllSee(userId: string, inst: number) {
  if (inst === 1) throw new Error("The first AllSee always stays. Turn it off instead.");
  const open = await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1 AND instance=$2 AND status='open'", [userId, inst]);
  if (Number(open?.n ?? 0) > 0) throw new Error(`This AllSee still holds ${open.n} coin${open.n === 1 ? "" : "s"}/stock${open.n === 1 ? "" : "s"}. Sell them first (Trades → Sell holdings), then remove it.`);
  await q("DELETE FROM allsee_settings WHERE user_id=$1 AND instance=$2", [userId, inst]);
}
