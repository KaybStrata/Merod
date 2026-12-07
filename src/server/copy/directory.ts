import "@/lib/server-only-shim";
import { one, q } from "../db";
import { audit } from "../audit";
import { HttpError } from "../errors";
import { getCredential } from "../providers/credentials";
import { contextFor, providerUsable } from "../providers/integrations";
import { readJson } from "../providers/http";
import { createFollow } from "./service";
import { CopySettings } from "./schema";

/**
 * Trader directory: everyone whose trading is visible to Merod, on and off the platform.
 *  - wallets: public Solana wallets trading the most active coins (Birdeye top traders, on-chain = public), plus any wallet you follow.
 *  - merod:   every Merod trader with a public profile; crypto and stock P&L, trades and win rate (30d). Mimic needs their consent.
 *  - stocks:  Merod traders with stock activity, including consenting traders' linked outside brokers.
 * Off-Merod stock and centralized-exchange trades are private (brokers don't publish who traded), so they can't be listed or mimicked.
 */
const SOL_MINT = "So11111111111111111111111111111111111111112";
const MIMIC = CopySettings.parse({ sizing: "percent", percent: 100, maxTradeUsd: 0, maxDailyUsd: 0, copySells: true, includeExternal: false, includePaper: false });
let walletCache: { at: number; key: string; rows: any[] } | null = null;

/** Birdeye's last error (shown to you instead of a vague "connect Birdeye"), and its last good answers kept in the DB. */
let lastBirdeyeError: string | null = null;
const birdeyeErr = (e: any) => { lastBirdeyeError = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 160); };
export function birdeyeLastError() { return lastBirdeyeError; }
async function saveGood(key: string, rows: any[]) { if (rows.length) await q("INSERT INTO provider_cache (key, value, updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()", [key, JSON.stringify(rows)]).catch(() => {}); }
async function lastGood(key: string, maxHours = 72): Promise<{ rows: any[]; at: string } | null> {
  const r = await one<any>("SELECT value, updated_at FROM provider_cache WHERE key=$1 AND updated_at > now() - make_interval(hours => $2::int)", [key, maxHours]).catch(() => null);
  return r && Array.isArray(r.value) && r.value.length ? { rows: r.value, at: r.updated_at } : null;
}

async function birdeyeWallets(userId: string) {
  const own = await one("SELECT 1 FROM user_provider_secrets WHERE user_id=$1 AND provider_id='birdeye' AND environment='production' AND status='connected'", [userId]);
  if (!own && !(await providerUsable("birdeye", "production"))) return { connected: false, rows: [] as any[] };
  const ck = own ? userId : "platform";
  if (walletCache && walletCache.key === ck && Date.now() - walletCache.at < 120_000) return { connected: true, rows: walletCache.rows };
  const key = await getCredential("birdeye", "production", "BIRDEYE_API_KEY", own ? userId : undefined);
  const ctx = contextFor("birdeye", "production", own ? { userId, userOnly: true } : {});
  const tokens = [{ symbol: "SOL", identifier: SOL_MINT }, ...(await q<any>(
    `SELECT upper(symbol) AS symbol, identifier FROM assets WHERE venue='solana' AND identifier <> 'native' AND last_price IS NOT NULL AND NOT ('demo_data'=ANY(risk_flags))
      ORDER BY volume_24h DESC NULLS LAST LIMIT 5`))];
  const byWallet = new Map<string, any>();
  for (const t of tokens) {
    try {
      const j = await readJson(await ctx.fetch(`https://public-api.birdeye.so/defi/v2/tokens/top_traders?address=${t.identifier}&time_frame=24h&sort_type=desc&sort_by=volume&offset=0&limit=10`,
        { headers: { "X-API-KEY": key!, "x-chain": "solana", accept: "application/json" } }), "birdeye");
      for (const it of j?.data?.items ?? []) {
        const w = it.owner; if (!w) continue;
        const cur = byWallet.get(w) ?? { address: w, tokens: [] as string[], trades: 0, buys: 0, sells: 0, buyUsd: 0, sellUsd: 0, volume: 0, source: "Birdeye (on-chain)" };
        cur.tokens.push(t.symbol); cur.trades += Number(it.trade ?? 0); cur.buys += Number(it.tradeBuy ?? 0); cur.sells += Number(it.tradeSell ?? 0);
        cur.buyUsd += Number(it.volumeBuy ?? 0); cur.sellUsd += Number(it.volumeSell ?? 0); cur.volume += Number(it.volume ?? 0);
        byWallet.set(w, cur);
      }
    } catch (e) { birdeyeErr(e); /* quota / endpoint unavailable: skip this token */ }
  }
  const rows = [...byWallet.values()].sort((a, b) => b.volume - a.volume).slice(0, 60);
  walletCache = { at: Date.now(), key: ck, rows };
  return { connected: true, rows };
}

let gainerCache: { at: number; key: string; rows: any[] } | null = null;
/** Most profitable public Solana wallets (Birdeye trader gainers, realised + unrealised PnL over 1 week / 1 day). */
async function birdeyeGainers(userId: string) {
  const own = await one("SELECT 1 FROM user_provider_secrets WHERE user_id=$1 AND provider_id='birdeye' AND environment='production' AND status='connected'", [userId]);
  if (!own && !(await providerUsable("birdeye", "production"))) return [];
  const ck = own ? userId : "platform";
  if (gainerCache && gainerCache.key === ck && Date.now() - gainerCache.at < 300_000) return gainerCache.rows;
  const key = await getCredential("birdeye", "production", "BIRDEYE_API_KEY", own ? userId : undefined);
  const ctx = contextFor("birdeye", "production", own ? { userId, userOnly: true } : {});
  const out: any[] = [];
  for (const type of ["1W", "today"]) {
    try {
      const j = await readJson(await ctx.fetch(`https://public-api.birdeye.so/trader/gainers-losers?type=${type}&sort_by=PnL&sort_type=desc&offset=0&limit=10`,
        { headers: { "X-API-KEY": key!, "x-chain": "solana", accept: "application/json" } }), "birdeye");
      for (const it of j?.data?.items ?? []) {
        if (!it.address) continue;
        const cur = out.find((x) => x.address === it.address);
        if (cur) { if (type === "today") cur.pnlToday = Number(it.pnl ?? 0); continue; }
        out.push({ address: it.address, pnl: type === "1W" ? Number(it.pnl ?? 0) : null, pnlToday: type === "today" ? Number(it.pnl ?? 0) : null, trades: Number(it.trade_count ?? 0), volume: Number(it.volume ?? 0), period: type === "1W" ? "7d" : "today", source: "Birdeye gainers" });
      }
    } catch (e) { birdeyeErr(e); /* endpoint/quota unavailable */ }
  }
  if (out.length) { await saveGood(`birdeye:gainers:${ck}`, out); lastBirdeyeError = null; }
  else { const g = await lastGood(`birdeye:gainers:${ck}`); if (g) return g.rows.map((r: any) => ({ ...r, staleAt: g.at })); }
  gainerCache = { at: Date.now(), key: ck, rows: out };
  return out;
}

/** Recent fills on Merod by traders with public profiles (crypto or stocks). Amounts only, never account details. */
async function recentTrades(userId: string, stock: boolean) {
  return q<any>(
    `SELECT o.id, o.side, o.filled_quantity AS qty, o.avg_fill_price AS price, o.filled_quantity*o.avg_fill_price AS usd, o.is_paper, o.updated_at AS at, o.realized_pnl,
            a.symbol, a.id AS asset_id, p.handle, p.display_name, p.allow_copy_trading
       FROM orders o JOIN assets a ON a.id=o.asset_id JOIN user_profiles p ON p.user_id=o.user_id
      WHERE o.status='filled' AND o.user_id <> $1 AND p.is_public AND o.updated_at > now() - interval '7 days' AND o.source <> 'copy'
        AND ${stock ? "a.asset_class IN ('stock','etf')" : "a.asset_class='crypto'"}
      ORDER BY o.updated_at DESC LIMIT 60`, [userId]);
}

export type GainerPeriod = "today" | "1m" | "15m" | "1h" | "4h" | "6h" | "12h" | "24h" | "7d";
export const GAINER_PERIODS: GainerPeriod[] = ["today", "1m", "15m", "1h", "4h", "6h", "12h", "24h", "7d"];
const TF_ALLOWED: [string, number][] = [["30m", 0.5], ["1h", 1], ["2h", 2], ["4h", 4], ["6h", 6], ["8h", 8], ["12h", 12], ["24h", 24]];
const flowCache = new Map<string, { at: number; rows: any[] }>();

/** Net flow (sold − bought, USD) per wallet over a Birdeye top-traders window, across SOL + the 5 most active Solana tokens. */
async function netFlowWallets(userId: string, tf: string) {
  const own = await one("SELECT 1 FROM user_provider_secrets WHERE user_id=$1 AND provider_id='birdeye' AND environment='production' AND status='connected'", [userId]);
  if (!own && !(await providerUsable("birdeye", "production"))) return [];
  const ck = `${own ? userId : "platform"}:${tf}`;
  const hit = flowCache.get(ck);
  if (hit && Date.now() - hit.at < 120_000) return hit.rows;
  const key = await getCredential("birdeye", "production", "BIRDEYE_API_KEY", own ? userId : undefined);
  const ctx = contextFor("birdeye", "production", own ? { userId, userOnly: true } : {});
  const tokens = [{ symbol: "SOL", identifier: SOL_MINT }, ...(await q<any>(
    `SELECT upper(symbol) AS symbol, identifier FROM assets WHERE venue='solana' AND identifier <> 'native' AND last_price IS NOT NULL AND NOT ('demo_data'=ANY(risk_flags)) ORDER BY volume_24h DESC NULLS LAST LIMIT 5`))];
  const by = new Map<string, any>();
  for (const t of tokens) {
    try {
      const j = await readJson(await ctx.fetch(`https://public-api.birdeye.so/defi/v2/tokens/top_traders?address=${t.identifier}&time_frame=${tf}&sort_type=desc&sort_by=volume&offset=0&limit=10`,
        { headers: { "X-API-KEY": key!, "x-chain": "solana", accept: "application/json" } }), "birdeye");
      for (const it of j?.data?.items ?? []) {
        if (!it.owner) continue;
        const c = by.get(it.owner) ?? { address: it.owner, buyUsd: 0, sellUsd: 0, trades: 0, volume: 0, tokens: [] as string[] };
        c.buyUsd += Number(it.volumeBuy ?? 0); c.sellUsd += Number(it.volumeSell ?? 0); c.trades += Number(it.trade ?? 0); c.volume += Number(it.volume ?? 0); c.tokens.push(t.symbol);
        by.set(it.owner, c);
      }
    } catch (e) { birdeyeErr(e); /* skip token */ }
  }
  let rows: any[] = [...by.values()];
  if (rows.length) { await saveGood(`birdeye:flow:${ck}`, rows); lastBirdeyeError = null; }
  else { const g = await lastGood(`birdeye:flow:${ck}`); if (g) rows = g.rows.map((r: any) => ({ ...r, staleAt: g.at })); }
  flowCache.set(ck, { at: Date.now(), rows });
  return rows;
}

/**
 * Top gainer wallets for a window. Uses Birdeye's PnL ranking where it exists (today, 7d) and the key allows it;
 * otherwise ranks by net flow over the closest supported window, clearly labelled "not PnL".
 */
export async function gainersForPeriod(userId: string, period: GainerPeriod) {
  if (period === "today" || period === "7d") {
    const pnl = (await birdeyeGainers(userId)).filter((g) => (period === "today" ? g.pnlToday != null : g.pnl != null))
      .map((g) => ({ ...g, value: period === "today" ? g.pnlToday : g.pnl, kind: "pnl", window: period === "today" ? "Today" : "7 days", roi: g.volume > 0 ? ((period === "today" ? g.pnlToday : g.pnl) ?? 0) / g.volume * 100 : null }));
    if (pnl.length) return pnl.sort((a, b) => b.value - a.value);
  }
  const hoursToday = (Date.now() - new Date().setUTCHours(0, 0, 0, 0)) / 3_600_000;
  const want = period === "today" ? Math.max(0.5, hoursToday) : period === "7d" ? 24 : period.endsWith("m") ? Number(period.replace("m", "")) / 60 : Number(period.replace("h", ""));
  const [tf, hrs] = TF_ALLOWED.find(([, h]) => h >= want) ?? TF_ALLOWED[TF_ALLOWED.length - 1];
  const rows = await netFlowWallets(userId, tf);
  const label = period === "today" ? `Today (since 00:00 UTC, ${tf} window)` : period === "7d" ? "Last 24h (7-day flow not available)"
    : want < hrs ? `Last ${tf} (the shortest window Birdeye offers for ${period})` : `Last ${hrs >= 1 ? `${hrs}h` : tf}`;
  return rows.map((w) => ({ address: w.address, value: w.sellUsd - w.buyUsd, kind: "net_flow", window: label, trades: w.trades, volume: w.volume, tokens: w.tokens, source: "Net flow (not PnL)", roi: w.buyUsd > 0 ? ((w.sellUsd - w.buyUsd) / w.buyUsd) * 100 : null }))
    .filter((w) => w.value > 0).sort((a, b) => b.value - a.value).slice(0, 200);
}

/** `limit` caps how many Merod traders come back (the page shows the top 200; mimic-top asks for everyone it may need). */
export async function directory(userId: string, period: GainerPeriod = "today", limit = 200) {
  const [bird, follows] = await Promise.all([
    birdeyeWallets(userId),
    q<any>(`SELECT f.id, f.kind, f.wallet_address, f.leader_user_id, f.status, f.mode, f.sizing, f.label,
                   (SELECT count(*)::int FROM copy_trade_events e WHERE e.follow_id=f.id AND e.created_at > now() - interval '7 days') AS seen_7d,
                   (SELECT max(e.leader_at) FROM copy_trade_events e WHERE e.follow_id=f.id) AS last_at
              FROM copy_follows f WHERE f.follower_id=$1`, [userId]),
  ]);
  const wallets = [...bird.rows];
  for (const f of follows.filter((x) => x.kind === "wallet" && !wallets.some((w) => w.address === x.wallet_address)))
    wallets.push({ address: f.wallet_address, tokens: [], trades: f.seen_7d, buys: null, sells: null, buyUsd: null, sellUsd: null, volume: null, source: "Followed by you", lastAt: f.last_at });
  const traders = await q<any>(
    `SELECT p.user_id, p.handle, p.display_name, p.avatar_color, p.allow_copy_trading,
            COUNT(o.*) FILTER (WHERE o.status='filled')::int AS trades,
            COUNT(o.*) FILTER (WHERE o.status='filled' AND o.side='sell' AND o.realized_pnl > 0)::int AS wins,
            COUNT(o.*) FILTER (WHERE o.status='filled' AND o.side='sell' AND o.realized_pnl <> 0)::int AS closes,
            COALESCE(SUM(o.realized_pnl) FILTER (WHERE a.asset_class='crypto'),0) AS crypto_pnl,
            COALESCE(SUM(o.realized_pnl) FILTER (WHERE a.asset_class IN ('stock','etf')),0) AS stock_pnl,
            COUNT(o.*) FILTER (WHERE o.status='filled' AND a.asset_class='crypto')::int AS crypto_trades,
            COUNT(o.*) FILTER (WHERE o.status='filled' AND a.asset_class IN ('stock','etf'))::int AS stock_trades,
            COALESCE(SUM(o.filled_quantity*o.avg_fill_price) FILTER (WHERE o.status='filled'),0) AS volume,
            BOOL_OR(NOT o.is_paper) AS has_live, MAX(o.updated_at) AS last_at,
            EXISTS (SELECT 1 FROM user_provider_secrets s WHERE s.user_id=p.user_id AND s.status='connected' AND s.provider_id IN ('alpaca_trading','kraken','coinbase_advanced')) AS outside_broker
       FROM user_profiles p
       LEFT JOIN orders o ON o.user_id=p.user_id AND o.updated_at > now() - interval '30 days' AND o.source <> 'copy'
       LEFT JOIN assets a ON a.id=o.asset_id
      WHERE p.user_id <> $1 AND COALESCE(p.is_public, true)
      GROUP BY p.user_id, p.handle, p.display_name, p.avatar_color, p.allow_copy_trading
      ORDER BY (COALESCE(SUM(o.realized_pnl),0)) DESC, COUNT(o.*) DESC LIMIT $2`, [userId, limit]).catch(async () => q<any>(
    `SELECT p.user_id, p.handle, p.display_name, p.avatar_color, p.allow_copy_trading, 0 AS trades, 0 AS wins, 0 AS closes, 0 AS crypto_pnl, 0 AS stock_pnl, 0 AS crypto_trades, 0 AS stock_trades, 0 AS volume, false AS has_live, NULL AS last_at, false AS outside_broker
       FROM user_profiles p WHERE p.user_id <> $1 LIMIT $2`, [userId, limit]));
  const userFollow = new Map(follows.filter((f) => f.kind === "user").map((f) => [f.leader_user_id, f]));
  const walletFollow = new Map(follows.filter((f) => f.kind === "wallet").map((f) => [f.wallet_address, f]));
  const mimicking = (f: any) => !!f && f.status === "active" && f.mode !== "watch" && f.sizing !== "fixed";
  const merod = traders.map((t) => ({
    handle: t.handle, name: t.display_name, color: t.avatar_color, copyable: !!t.allow_copy_trading, trades: t.trades, winRate: t.closes ? (t.wins / t.closes) * 100 : null,
    cryptoPnl: Number(t.crypto_pnl), stockPnl: Number(t.stock_pnl), cryptoTrades: t.crypto_trades, stockTrades: t.stock_trades, volume: Number(t.volume), live: !!t.has_live,
    outsideBroker: !!t.outside_broker && !!t.allow_copy_trading, lastAt: t.last_at, follow: userFollow.get(t.user_id) ?? null, mimic: mimicking(userFollow.get(t.user_id)),
  }));
  const [gainersRaw, cryptoTrades, stockTrades] = await Promise.all([gainersForPeriod(userId, period), recentTrades(userId, false), recentTrades(userId, true)]);
  const gainers = gainersRaw;
  const shape = (t: any) => ({ ...t, qty: Number(t.qty), price: Number(t.price), usd: Number(t.usd), realized_pnl: Number(t.realized_pnl), mimic: mimicking([...userFollow.entries()].find(([, f]) => f.label === `@${t.handle}`)?.[1]) });
  return {
    wallets: wallets.map((w) => ({ ...w, follow: walletFollow.get(w.address) ?? null, mimic: mimicking(walletFollow.get(w.address)) })),
    gainers: gainers.map((w) => ({ ...w, mimic: mimicking(walletFollow.get(w.address)) })),
    cryptoTrades: cryptoTrades.map(shape), stockTrades: stockTrades.map(shape),
    birdeye: bird.connected,
    merod: merod.filter((m) => m.cryptoTrades > 0 || m.stockTrades === 0),
    stocks: merod.filter((m) => m.stockTrades > 0 || m.outsideBroker),
    limits: "Off-Merod stock trades and centralized-exchange (Coinbase, Kraken, Binance) trades are private, so they can't be listed or mimicked. Public Solana wallets and Merod traders who allow copying can be.",
  };
}

/** Mimic switch for many targets at once. On = create/resume a mimic follow for each; Off = pause them. */
/**
 * Mimic the top traders of ONE token (Markets → Top gainers): its biggest public wallets in the last 24h, ranked by
 * net flow (sold − bought, i.e. cash taken out) or volume. Optionally copy only their trades in that token.
 */
/** Safety ceilings (each mimic is still capped by its own daily $ limit). */
export const MAX_WALLETS_PER_TOKEN = 1000;
export const MAX_TARGETS = 100_000;
export type MimicOpts ={ live?: boolean; perTradeUsd?: number | null; maxDailyUsd?: number | null; budgetUsd?: number | null };
/**
 * Follow settings for a mimic: paper or real money (crypto → your Merod Wallet, stocks → your live broker),
 * same size as the trader (default) or a fixed $ per trade.
 */
export async function mimicSettings(userId: string, kind: "crypto" | "stock", o: MimicOpts = {}) {
  let accountId: string | null = null, note = "paper";
  if (o.live) {
    const a = kind === "crypto"
      ? await one<any>("SELECT id, label FROM trading_accounts WHERE user_id=$1 AND status='active' AND provider_id='merod_wallet' ORDER BY created_at LIMIT 1", [userId])
      : await one<any>("SELECT id, label FROM trading_accounts WHERE user_id=$1 AND status='active' AND kind='brokerage' AND COALESCE(metadata->>'environment','production')='production' AND provider_id IN ('alpaca_trading','tradier','snaptrade') ORDER BY created_at LIMIT 1", [userId]);
    if (!a) throw new HttpError(400, kind === "crypto" ? "Create a Merod Wallet first (Wallet & Funds) to mimic crypto with real money" : "Connect a live stock broker (Alpaca) first to mimic stock traders with real money");
    accountId = a.id; note = `real money · ${a.label}`;
  } else {
    accountId = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper' ORDER BY created_at LIMIT 1", [userId]))?.id ?? null;
  }
  const settings = CopySettings.parse({
    accountId, includeExternal: false, includePaper: false, copySells: true, maxTradeUsd: 0, maxDailyUsd: o.maxDailyUsd ?? 0, budgetUsd: o.budgetUsd ?? 0,
    // A budget with no per-trade size: copy each buy at up to 25% of the budget, so one trade never uses it all.
    ...(o.budgetUsd && !o.perTradeUsd ? { sizing: "fixed", fixedUsd: Math.max(1, +(o.budgetUsd / 4).toFixed(2)) } : {}),
    ...(o.perTradeUsd ? { sizing: "fixed", fixedUsd: o.perTradeUsd } : { sizing: "percent", percent: 100 }),
  });
  return { settings, note };
}

export async function mimicTokenTraders(userId: string, assetId: string, count: number, onlyThisToken: boolean, opts: MimicOpts = {}) {
  const a = await one<any>("SELECT id, symbol, venue, identifier FROM assets WHERE id=$1", [assetId]);
  if (!a) throw new HttpError(404, "Asset not found");
  if (a.venue !== "solana") throw new HttpError(400, `${a.symbol} isn't a Solana token: only public Solana wallets can be mimicked`);
  const own = await one("SELECT 1 FROM user_provider_secrets WHERE user_id=$1 AND provider_id='birdeye' AND environment='production' AND status='connected'", [userId]);
  if (!own && !(await providerUsable("birdeye", "production"))) throw new HttpError(400, "Connect Birdeye (Admin → Integrations or Broker & API keys) to find a token's top traders");
  const key = await getCredential("birdeye", "production", "BIRDEYE_API_KEY", own ? userId : undefined);
  const ctx = contextFor("birdeye", "production", own ? { userId, userOnly: true } : {});
  const mint = a.identifier === "native" ? SOL_MINT : a.identifier;
  // Birdeye returns 10 traders per page: page through until we have as many wallets as asked.
  const want = Math.max(1, Math.min(MAX_WALLETS_PER_TOKEN, Math.floor(count)));
  const traders: { address: string; net: number; volume: number }[] = [];
  for (let offset = 0; traders.length < want && offset < MAX_WALLETS_PER_TOKEN; offset += 10) {
    const j = await readJson(await ctx.fetch(`https://public-api.birdeye.so/defi/v2/tokens/top_traders?address=${mint}&time_frame=24h&sort_type=desc&sort_by=volume&offset=${offset}&limit=10`,
      { headers: { "X-API-KEY": key!, "x-chain": "solana", accept: "application/json" } }), "birdeye");
    const page = (j?.data?.items ?? []).filter((it: any) => it.owner && !traders.some((t) => t.address === it.owner))
      .map((it: any) => ({ address: it.owner as string, net: Number(it.volumeSell ?? 0) - Number(it.volumeBuy ?? 0), volume: Number(it.volume ?? 0) }));
    traders.push(...page);
    if (page.length < 10) break; // no more pages
  }
  if (!traders.length) throw new HttpError(404, `No public top traders found for ${a.symbol} in the last 24h`);
  const ranked = [...traders].sort((x, y) => y.net - x.net || y.volume - x.volume).slice(0, want);
  const scope = onlyThisToken ? { label: `${a.symbol} only`, symbol: a.symbol } : null;
  const { settings, note } = await mimicSettings(userId, "crypto", opts);
  const r = await mimicMany(userId, "wallets", true, ranked.map((t) => t.address), scope, settings);
  return { ...r, symbol: a.symbol, wallets: ranked, account: note };
}

/**
 * "Mimic the top 50 stock and crypto traders this week": crypto = top public Solana wallets for the window,
 * stocks = Merod traders (and their consenting outside brokers) ranked by stock P&L. Runs immediately (owner only).
 */
/** Why no wallets came back: not connected, or what Birdeye actually said. */
async function noWalletsReason(userId: string) {
  const own = await one("SELECT 1 FROM user_provider_secrets WHERE user_id=$1 AND provider_id='birdeye' AND environment='production' AND status='connected'", [userId]);
  if (!own && !(await providerUsable("birdeye", "production"))) return "Birdeye isn't connected, and it's where Merod finds top Solana wallets: add your Birdeye API key in Admin → Integrations (or Settings → Broker & API keys)";
  const err = lastBirdeyeError;
  if (err && /\b429\b|rate|limit|too many/i.test(err)) return `Birdeye is rate-limiting Merod right now (${err}). Try again in a minute, or upgrade the Birdeye plan for more requests`;
  if (err && /\b40[13]\b|unauthor|forbidden|invalid.*key|api key/i.test(err)) return `Birdeye refused the API key (${err}). Check the key in Admin → Integrations; some lists need a paid Birdeye plan`;
  return err ? `Birdeye didn't return any wallets (${err})` : "Birdeye returned no profitable wallets for this window. Try “this week” or “today”";
}

export async function mimicTop(userId: string, o: { count: number; crypto: boolean; stocks: boolean; period: GainerPeriod } & MimicOpts) {
  const n = Math.max(1, Math.min(MAX_TARGETS, o.count));
  const out: { crypto?: any; stocks?: any; merodCrypto?: any } = {};
  // Each market runs on its own: a missing wallet/broker for one never cancels the other.
  const dir = await directory(userId, o.period, MAX_TARGETS).catch(() => null);
  if (o.crypto) {
    try {
      const { settings, note } = await mimicSettings(userId, "crypto", o);
      const wallets = (await gainersForPeriod(userId, o.period).catch(() => [] as any[])).slice(0, n);
      out.crypto = wallets.length ? { ...(await mimicMany(userId, "wallets", true, wallets.map((w: any) => w.address), null, settings)), account: note, window: wallets[0]?.window, kind: wallets[0]?.kind, staleAt: wallets[0]?.staleAt ?? null }
        : { done: 0, skipped: [], account: note, note: await noWalletsReason(userId) };
      const merodCrypto = (dir?.merod ?? []).filter((t: any) => t.copyable && t.cryptoTrades > 0).sort((a: any, b: any) => b.cryptoPnl - a.cryptoPnl).slice(0, n);
      if (merodCrypto.length) out.merodCrypto = await mimicMany(userId, "merod", true, merodCrypto.map((t: any) => t.handle), { label: "Crypto only", assetClasses: ["crypto"] }, settings);
    } catch (e: any) { out.crypto = { done: 0, skipped: [], note: e.message }; }
  }
  if (o.stocks) {
    try {
      const { settings, note } = await mimicSettings(userId, "stock", o);
      const top = (dir?.stocks ?? []).filter((t: any) => t.copyable).sort((a: any, b: any) => b.stockPnl - a.stockPnl).slice(0, n);
      out.stocks = top.length ? { ...(await mimicMany(userId, "stocks", true, top.map((t: any) => t.handle), { label: "Stocks only", assetClasses: ["stock", "etf"] }, settings)), account: note }
        : { done: 0, skipped: [], account: note, note: "No Merod stock traders allow copying yet" };
    } catch (e: any) { out.stocks = { done: 0, skipped: [], note: e.message }; }
  }
  return out;
}

export async function mimicMany(userId: string, group: "wallets" | "merod" | "stocks", on: boolean, targets: string[], scope: { label: string; symbol?: string; assetClasses?: string[] } | null = null, settings: any = MIMIC) {
  const list = [...new Set(targets)].slice(0, MAX_TARGETS);
  if (!list.length) throw new HttpError(400, "Nothing to mimic in this list");
  let done = 0; const skipped: string[] = [];
  for (const t of list) {
    try {
      if (group === "wallets") {
        if (on) await createFollow(userId, { kind: "wallet", network: "solana", address: t }, settings, "copy", scope);
        else await q("UPDATE copy_follows SET status='paused' WHERE follower_id=$1 AND kind='wallet' AND wallet_address=$2", [userId, t]);
      } else {
        if (on) await createFollow(userId, { kind: "user", handle: t }, settings, "copy", group === "stocks" ? (scope ?? { label: "Stocks only", assetClasses: ["stock", "etf"] }) : scope);
        else await q("UPDATE copy_follows SET status='paused' WHERE follower_id=$1 AND kind='user' AND leader_user_id=(SELECT user_id FROM user_profiles WHERE lower(handle)=lower($2))", [userId, t.replace(/^@/, "")]);
      }
      done++;
    } catch (e: any) { skipped.push(`${t.slice(0, 12)}: ${String(e.message).slice(0, 80)}`); }
  }
  await audit({ actorType: "user", actorId: userId, userId, action: on ? "copy.mimic_all_on" : "copy.mimic_all_off", data: { group, count: done } }).catch(() => {});
  return { done, skipped };
}

/** Single Merod trader mimic switch. */
export async function mimicTrader(userId: string, handle: string, on: boolean) {
  return mimicMany(userId, "merod", on, [handle]);
}
