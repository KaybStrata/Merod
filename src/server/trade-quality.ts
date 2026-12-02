import "@/lib/server-only-shim";
import { one, q } from "./db";

/**
 * Trade quality: checks every bot buy goes through before it's sent, so trades are smoother and fewer are bad.
 * Each one is a switch in Settings → Trade quality (and skips a buy rather than blocking anything else):
 *  - entry filters      skip coins that already pumped hard (24h > 80%) or carry rug / honeypot / scam flags
 *  - coin memory        skip coins that keep losing for YOU (last 3 sells on it lost and it's down over 7 days)
 *  - market regime      no new crypto buys while the market crashes (BTC −8% in 24h), no new stock buys when SPY −3%
 *  - news mood          skip buys when today's headlines about the coin/stock are clearly negative
 *  - volatility sizing  smaller buys on wild coins, a bit bigger on steady ones
 *  - liquidity sizing   a buy is at most N% of the coin's market liquidity (default 1%), so it can be sold again
 * Plus auto-pause losers (off by default): a bot that loses N sells in a row is paused and you're told.
 */
export type Quality = { entry_filters: boolean; coin_memory: boolean; regime_aware: boolean; news_aware: boolean; vol_sizing: boolean; liquidity_pct: number; auto_pause_losers: boolean; pause_after_losses: number };
const DEFAULTS: Quality = { entry_filters: true, coin_memory: true, regime_aware: true, news_aware: true, vol_sizing: true, liquidity_pct: 1, auto_pause_losers: false, pause_after_losses: 5 };

const qCache = new Map<string, { at: number; v: Quality }>();
export async function getQuality(userId: string): Promise<Quality> {
  const c = qCache.get(userId);
  if (c && Date.now() - c.at < 30_000) return c.v;
  const r = await one<any>("SELECT never_block, entry_filters, coin_memory, regime_aware, news_aware, vol_sizing, liquidity_pct, auto_pause_losers, pause_after_losses FROM risk_settings WHERE user_id=$1", [userId]).catch(() => null);
  const v: Quality = r ? { ...DEFAULTS, ...Object.fromEntries(Object.entries(r).filter(([, x]) => x != null)), liquidity_pct: Number(r.liquidity_pct ?? 1), pause_after_losses: Number(r.pause_after_losses ?? 5) } as Quality : DEFAULTS;
  qCache.set(userId, { at: Date.now(), v });
  return v;
}
export const clearQualityCache = (userId: string) => qCache.delete(userId);

/** Market regime from BTC (crypto) and SPY (stocks): up / choppy / down / crash. Cached 60s. */
let regimeCache: { at: number; v: any } | null = null;
export async function marketRegime() {
  if (regimeCache && Date.now() - regimeCache.at < 60_000) return regimeCache.v;
  const rows = await q<any>("SELECT upper(symbol) AS s, change_24h FROM assets WHERE upper(symbol) IN ('BTC','SPY') AND last_price IS NOT NULL AND change_24h IS NOT NULL ORDER BY market_cap DESC NULLS LAST").catch(() => []);
  const btc = rows.find((r) => r.s === "BTC") ? Number(rows.find((r) => r.s === "BTC").change_24h) : null;
  const spy = rows.find((r) => r.s === "SPY") ? Number(rows.find((r) => r.s === "SPY").change_24h) : null;
  const name = (x: number | null, crash: number, down: number) => x == null ? "unknown" : x <= crash ? "crash" : x <= down ? "down" : x >= 3 ? "up" : "choppy";
  const v = { crypto: name(btc, -8, -3), stocks: name(spy, -3, -1), btc, spy };
  regimeCache = { at: Date.now(), v };
  return v;
}

/** Headline mood for a symbol over the last 24h: −1 (clearly bad) … +1 (clearly good). Cached 10 min. */
const NEG = /\b(hack(ed)?|exploit|rug ?pull|scam|fraud|lawsuit|sued|sec charges?|delist(ed|ing)?|bankrupt(cy)?|crash(es|ed)?|plunge[sd]?|collapse[sd]?|halt(ed)?|investigation|downgrade[sd]?|recall|layoffs?|miss(es|ed)? estimates)\b/i;
const POS = /\b(surge[sd]?|soar(s|ed)?|rall(y|ies|ied)|beat(s)? estimates|upgrade[sd]?|record high|partnership|approv(al|ed)|launch(es|ed)?|adoption|etf inflows?|buyback)\b/i;
const moodCache = new Map<string, { at: number; v: { mood: number; headline: string | null } }>();
export async function newsMood(symbol: string) {
  const k = symbol.toUpperCase(), c = moodCache.get(k);
  if (c && Date.now() - c.at < 600_000) return c.v;
  let v = { mood: 0, headline: null as string | null };
  try {
    const { getNews } = await import("./news/service");
    const items: any[] = (await getNews({ symbol: k, limit: 15 })).items ?? [];
    const recent = (Array.isArray(items) ? items : []).filter((a) => !a.publishedAt || Date.now() - new Date(a.publishedAt).getTime() < 86_400_000);
    let score = 0, worst: string | null = null;
    for (const a of recent) { const t = `${a.title} ${a.summary ?? ""}`; if (NEG.test(t)) { score -= 1; worst ??= a.title; } if (POS.test(t)) score += 1; }
    v = { mood: recent.length ? Math.max(-1, Math.min(1, score / Math.max(2, recent.length / 2))) : 0, headline: worst };
  } catch { /* no news: neutral */ }
  moodCache.set(k, { at: Date.now(), v });
  return v;
}

/** Does this coin keep losing for this user? (last 3 sells on it all lost, and 7-day result negative) */
async function coinLosing(userId: string, assetId: string) {
  const s = await q<any>("SELECT realized_pnl FROM orders WHERE user_id=$1 AND asset_id=$2 AND side='sell' AND status IN ('filled','partially_filled') ORDER BY updated_at DESC LIMIT 3", [userId, assetId]).catch(() => []);
  if (s.length < 3 || !s.every((x) => Number(x.realized_pnl) < 0)) return false;
  const w = await one<any>("SELECT COALESCE(SUM(realized_pnl),0) AS p FROM orders WHERE user_id=$1 AND asset_id=$2 AND side='sell' AND status IN ('filled','partially_filled') AND updated_at > now() - interval '7 days'", [userId, assetId]).catch(() => null);
  return Number(w?.p ?? 0) < 0;
}

/** Before a bot buy: skip it (with a reason) or return the adjusted dollar size. */
export async function preBuyCheck(userId: string, a: any, notional: number): Promise<{ skip?: string; notional: number; notes: string[] }> {
  const r = await preBuyCheckRaw(userId, a, notional);
  // "Never block" (Settings): nothing stops a bot from trading — a skip becomes a note and the buy goes ahead.
  if (r.skip && (await getQuality(userId) as any).never_block) return { notional: r.notional, notes: [...r.notes, `Heads-up (not blocking): ${r.skip}`] };
  return r;
}
async function preBuyCheckRaw(userId: string, a: any, notional: number): Promise<{ skip?: string; notional: number; notes: string[] }> {
  const qy = await getQuality(userId);
  const notes: string[] = [];
  const chg = a.change_24h != null ? Number(a.change_24h) : null;
  const flags: string[] = a.risk_flags ?? [];
  if (qy.entry_filters) {
    if (chg != null && chg > 80) return { skip: `${a.symbol} is already up ${chg.toFixed(0)}% in 24h (likely the top) — entry filter`, notional, notes };
    const bad = flags.find((f) => /rug|honeypot|scam|blacklist/i.test(f));
    if (bad) return { skip: `${a.symbol} is flagged “${bad}” — entry filter`, notional, notes };
  }
  if (qy.coin_memory && await coinLosing(userId, a.id)) return { skip: `${a.symbol} lost on your last 3 sells and is down over 7 days — coin memory`, notional, notes };
  if (qy.regime_aware) {
    const r = await marketRegime();
    const isStock = ["stock", "etf"].includes(a.asset_class);
    if (!isStock && r.crypto === "crash") return { skip: `crypto market is crashing (BTC ${r.btc?.toFixed(1)}% in 24h) — no new crypto buys until it calms down (market regime)`, notional, notes };
    if (isStock && r.stocks === "crash") return { skip: `stock market is crashing (SPY ${r.spy?.toFixed(1)}% today) — no new stock buys (market regime)`, notional, notes };
  }
  if (qy.news_aware) {
    const m = await newsMood(a.symbol);
    if (m.mood <= -0.5) return { skip: `bad news on ${a.symbol}: “${String(m.headline ?? "negative headlines").slice(0, 100)}” — news mood`, notional, notes };
  }
  let n = notional;
  if (qy.vol_sizing && chg != null && Math.abs(chg) > 0) {
    const f = Math.min(1.5, Math.max(0.3, 6 / Math.abs(chg)));
    if (Math.abs(f - 1) > 0.05) { n = n * f; notes.push(`size ×${f.toFixed(2)} for a ${Math.abs(chg).toFixed(1)}% daily move (volatility sizing)`); }
  }
  const liq = Number(a.liquidity_usd ?? 0);
  if (qy.liquidity_pct > 0 && liq > 0 && n > liq * qy.liquidity_pct / 100) {
    const cap = liq * qy.liquidity_pct / 100;
    notes.push(`capped at $${cap.toFixed(2)} = ${qy.liquidity_pct}% of its $${Math.round(liq).toLocaleString()} liquidity, so it can be sold again (liquidity sizing)`);
    n = cap;
  }
  return { notional: Math.max(1, Math.round(n * 100) / 100), notes };
}

/** After a bot's sell: N losses in a row → pause the bot and tell the user (only when switched on). */
export async function afterSellCheck(b: any) {
  const qy = await getQuality(b.user_id);
  if (!qy.auto_pause_losers || b.status !== "running") return null;
  const n = Math.max(2, qy.pause_after_losses);
  const s = await q<any>("SELECT realized_pnl FROM orders WHERE source='bot' AND source_ref=$1 AND side='sell' AND status IN ('filled','partially_filled') ORDER BY updated_at DESC LIMIT $2", [String(b.id), n]).catch(() => []);
  if (s.length < n || !s.every((x) => Number(x.realized_pnl) < 0)) return null;
  await q("UPDATE trading_bots SET status='paused', updated_at=now() WHERE id=$1", [b.id]);
  await q("INSERT INTO bot_activity_logs (bot_id, level, message) VALUES ($1,'control',$2)", [b.id, `Paused: ${n} losing sells in a row (auto-pause losers). Turn it back on any time.`]).catch(() => {});
  const { notify } = await import("./engine/engine");
  await notify(b.user_id, "bot", `${b.name} paused after ${n} losses in a row`, "Auto-pause losers stopped it. Turn it back on, or adjust it, from Bots.", `/bots/${b.id}`).catch(() => {});
  return n;
}
