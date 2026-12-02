import "@/lib/server-only-shim";
import { one, q } from "./db";

/**
 * Options (paper): calls and puts on any stock, ETF or coin Merod prices. No options price feed is connected, so each
 * contract is priced with Black-Scholes from the live underlying price and its recent volatility (labelled
 * "model: black-scholes"). One contract = 100 shares/units; the asset's price is the price of ONE contract
 * (premium × 100), so quantities are contracts. Real-money options need a broker with options support (not connected),
 * so the engine refuses them for real money. At expiry a contract settles at its intrinsic value (can be $0).
 */
export type Right = "call" | "put";
export type OptionMeta = { underlying_id: string; underlying: string; expiry: string; strike: number; right: Right; multiplier: number };

const MULT = 100, RATE = 0.04;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Standard normal CDF (Abramowitz–Stegun). */
function ncdf(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp(-x * x / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}
/** Black-Scholes price per share. */
export function bsPrice(S: number, K: number, T: number, sigma: number, right: Right, r = RATE) {
  if (T <= 0 || sigma <= 0) return Math.max(0, right === "call" ? S - K : K - S);
  const d1 = (Math.log(S / K) + (r + sigma * sigma / 2) * T) / (sigma * Math.sqrt(T)), d2 = d1 - sigma * Math.sqrt(T);
  return right === "call" ? S * ncdf(d1) - K * Math.exp(-r * T) * ncdf(d2) : K * Math.exp(-r * T) * ncdf(-d2) - S * ncdf(-d1);
}
export const intrinsic = (S: number, m: OptionMeta) => Math.max(0, m.right === "call" ? S - m.strike : m.strike - S);

/** OCC-style symbol: AAPL270116C00200000 */
export function occSymbol(und: string, expiry: Date, right: Right, strike: number) {
  const y = String(expiry.getUTCFullYear()).slice(2), mo = String(expiry.getUTCMonth() + 1).padStart(2, "0"), d = String(expiry.getUTCDate()).padStart(2, "0");
  return `${und.toUpperCase().replace(/[^A-Z0-9]/g, "")}${y}${mo}${d}${right === "call" ? "C" : "P"}${String(Math.round(strike * 1000)).padStart(8, "0")}`;
}
export const optionName = (m: OptionMeta) => {
  const e = new Date(m.expiry);
  return `${m.underlying} ${MONTHS[e.getUTCMonth()][0].toUpperCase() + MONTHS[e.getUTCMonth()].slice(1)} ${e.getUTCDate()} '${String(e.getUTCFullYear()).slice(2)} $${m.strike} ${m.right === "call" ? "Call" : "Put"}`;
};

/** Annualised volatility from recent hourly bars (fallback: crypto 80%, stocks 35%). */
async function volatility(assetId: string, cls: string) {
  const bars = await q<any>("SELECT close FROM price_bars WHERE asset_id=$1 AND timeframe='1h' ORDER BY ts DESC LIMIT 168", [assetId]).catch(() => []);
  const px = bars.map((b) => Number(b.close)).filter((x) => x > 0).reverse();
  const crypto = cls === "crypto";
  if (px.length >= 24) {
    const r: number[] = [];
    for (let i = 1; i < px.length; i++) r.push(Math.log(px[i] / px[i - 1]));
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
    const ann = sd * Math.sqrt(crypto ? 24 * 365 : 6.5 * 252);
    if (Number.isFinite(ann) && ann > 0) return Math.min(3, Math.max(0.1, ann));
  }
  return crypto ? 0.8 : 0.35;
}

/** Next Friday on/after a date (US options expire Fridays). */
function fridayOnOrAfter(d: Date) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 20)); while (x.getUTCDay() !== 5) x.setUTCDate(x.getUTCDate() + 1); return x; }
function thirdFriday(year: number, month: number) { const x = new Date(Date.UTC(year, month, 1, 20)); let n = 0; while (true) { if (x.getUTCDay() === 5 && ++n === 3) return x; x.setUTCDate(x.getUTCDate() + 1); } }

/** "jan 16", "1/16", "1/16/27", "january 16 2027", "next friday", "this friday", "in 2 weeks", "30 days", "next month" → expiry. Default ≈ 30 days. */
export function parseExpiry(t: string, now = new Date()): Date {
  const s = t.toLowerCase();
  let m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (m) { let y = m[3] ? Number(m[3]) : now.getUTCFullYear(); if (y < 100) y += 2000; const d = new Date(Date.UTC(y, Number(m[1]) - 1, Number(m[2]), 20)); if (!m[3] && d < now) d.setUTCFullYear(y + 1); return d; }
  m = s.match(new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`));
  if (m) { const y = m[3] ? Number(m[3]) : now.getUTCFullYear(); const d = new Date(Date.UTC(y, MONTHS.indexOf(m[1]), Number(m[2]), 20)); if (!m[3] && d < now) d.setUTCFullYear(y + 1); return d; }
  if (/\bnext friday\b/.test(s)) { const d = fridayOnOrAfter(new Date(now.getTime() + 86_400_000)); d.setUTCDate(d.getUTCDate() + 7); return d; }
  if (/\b(this )?friday\b/.test(s)) return fridayOnOrAfter(new Date(now.getTime() + 86_400_000));
  m = s.match(/\b(?:in\s+)?(\d{1,3})\s*(day|week|month)s?\b(?:\s+out)?/);
  if (m) { const n = Number(m[1]); return fridayOnOrAfter(new Date(now.getTime() + n * (m[2] === "day" ? 1 : m[2] === "week" ? 7 : 30) * 86_400_000)); }
  if (/\bnext month\b|\bmonthly\b/.test(s)) return thirdFriday(now.getUTCMonth() === 11 ? now.getUTCFullYear() + 1 : now.getUTCFullYear(), (now.getUTCMonth() + 1) % 12);
  return fridayOnOrAfter(new Date(now.getTime() + 28 * 86_400_000));
}

const step = (S: number) => S < 5 ? 0.5 : S < 25 ? 1 : S < 200 ? 5 : S < 1000 ? 10 : S < 10_000 ? 50 : 500;
const roundStrike = (x: number, S: number) => Math.max(step(S), Math.round(x / step(S)) * step(S));

export type OptionAsk = { side: "buy" | "sell"; underlying: string; right: Right; strike: number | null; strikePct: number | null; expiry: Date; qty: number | null; usd: number | null; all: boolean };

/** Read an options request out of a prompt ("buy 2 AAPL $200 calls expiring jan 16", "buy $500 of SPY puts", "sell my TSLA calls"). */
export async function parseOptionText(text: string): Promise<OptionAsk | null> {
  const t = text.toLowerCase();
  const occ = text.match(/\b([A-Z]{1,6})(\d{6})([CP])(\d{8})\b/);
  if (!occ && !/\b(calls?|puts?)\b|\b\d+(?:\.\d+)?\s*[cp]\b/.test(t)) return null;
  if (!occ && !/\b(calls?|puts?|options?|strike|expir|contract)/.test(t) && !/\b\d+(?:\.\d+)?\s*[cp]\b/.test(t)) return null;
  const side = /\b(sell|close|exit|dump)\b/.test(t) ? "sell" : "buy";
  if (occ) {
    const exp = new Date(Date.UTC(2000 + Number(occ[2].slice(0, 2)), Number(occ[2].slice(2, 4)) - 1, Number(occ[2].slice(4, 6)), 20));
    return { side, underlying: occ[1], right: occ[3] === "C" ? "call" : "put", strike: Number(occ[4]) / 1000, strikePct: null, expiry: exp, qty: Number(t.match(/\b(\d+)\s*(?:contracts?|x)\b/)?.[1] ?? NaN) || null, usd: null, all: /\ball\b|\bmy\b/.test(t) };
  }
  const right: Right = /\bputs?\b|\b\d+(?:\.\d+)?\s*p\b/.test(t) ? "put" : "call";
  const { extractAsset } = await import("./ai/parser");
  const clean = text.replace(/\b(calls?|puts?|options?|contracts?|strike|expir\w*|otm|itm|atm|out of the money|in the money|at the money)\b/gi, " ").replace(/\$?\d+(?:\.\d+)?\s*[cp]\b/gi, " ");
  const und = extractAsset(clean).symbol;
  if (!und) return null;
  const sm = t.match(/\$\s?(\d+(?:\.\d+)?)\s*(?:strike\s*)?(?:calls?|puts?|c\b|p\b)|\b(\d+(?:\.\d+)?)\s*(?:strike|[cp]\b)|strike\s*(?:of\s*|at\s*)?\$?\s?(\d+(?:\.\d+)?)/);
  const pm = t.match(/(\d+(?:\.\d+)?)\s*%\s*(otm|itm|out of the money|in the money)/);
  const qty = Number(t.match(/\b(?:buy|sell|get)\s+(\d{1,4})\b(?!\s*%)(?!\s*(?:day|week|month))/)?.[1] ?? t.match(/\b(\d{1,4})\s*contracts?\b/)?.[1] ?? NaN);
  const usdM = t.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:of|worth)\b/);
  const pct = pm ? Number(pm[1]) * (/itm|in the money/.test(pm[2]) ? -1 : 1) : null;
  return { side, underlying: und, right, strike: sm ? Number(sm[1] ?? sm[2] ?? sm[3]) : null, strikePct: pct, expiry: parseExpiry(t), qty: Number.isFinite(qty) && qty > 0 ? qty : null, usd: usdM ? Number(usdM[1].replace(/,/g, "")) : null, all: side === "sell" && /\b(all|my|everything)\b/.test(t) };
}

/** Find or create the option contract asset and price it now. */
export async function ensureOption(underlyingSymbol: string, expiry: Date, right: Right, strike: number | null, strikePct: number | null = null) {
  const u = await one<any>(`SELECT id, symbol, asset_class, last_price FROM assets WHERE upper(symbol)=upper($1) AND asset_class IN ('stock','etf','crypto') AND last_price > 0
                             ORDER BY (asset_class IN ('stock','etf')) DESC, market_cap DESC NULLS LAST LIMIT 1`, [underlyingSymbol]);
  if (!u) throw new Error(`I couldn't find a price for ${underlyingSymbol.toUpperCase()}, so I can't price its options.`);
  const S = Number(u.last_price);
  const K = strike ?? roundStrike(S * (1 + ((strikePct ?? 0) / 100) * (right === "call" ? 1 : -1)), S);
  const exp = expiry.getTime() < Date.now() + 86_400_000 ? fridayOnOrAfter(new Date(Date.now() + 86_400_000)) : expiry;
  const meta: OptionMeta = { underlying_id: u.id, underlying: String(u.symbol).toUpperCase(), expiry: exp.toISOString(), strike: K, right, multiplier: MULT };
  const sym = occSymbol(meta.underlying, exp, right, K);
  let a = await one<any>("SELECT * FROM assets WHERE venue='OPTIONS' AND identifier=$1", [sym]);
  if (!a) a = await one<any>(`INSERT INTO assets (asset_class, symbol, name, venue, identifier, tradability, categories, option_meta) VALUES ('option',$1,$2,'OPTIONS',$1,'paper_tradable','{options}',$3)
                              ON CONFLICT (venue, identifier) DO UPDATE SET option_meta=EXCLUDED.option_meta RETURNING *`, [sym, optionName(meta), JSON.stringify(meta)]);
  return priceOption(a);
}

/** Re-price one contract from its underlying (Black-Scholes); expired ones are worth their intrinsic value. */
export async function priceOption(a: any) {
  const m: OptionMeta = a.option_meta;
  const u = await one<any>("SELECT last_price, asset_class FROM assets WHERE id=$1", [m.underlying_id]);
  const S = Number(u?.last_price ?? 0);
  if (!(S > 0)) return a;
  const T = Math.max(0, (new Date(m.expiry).getTime() - Date.now()) / (365 * 86_400_000));
  const sigma = await volatility(m.underlying_id, u.asset_class);
  const perShare = T > 0 ? bsPrice(S, m.strike, T, sigma, m.right) : intrinsic(S, m);
  const contract = Math.max(0.01, Math.round(perShare * MULT * 100) / 100);
  const row = await one<any>(`UPDATE assets SET last_price=$2, price_source='model:black-scholes', price_updated_at=now(), liquidity_usd=NULL,
                                option_meta = option_meta || $3::jsonb WHERE id=$1 RETURNING *`,
    [a.id, contract, JSON.stringify({ underlying_price: S, iv: Math.round(sigma * 1000) / 1000, days_left: Math.round(T * 365 * 10) / 10 })]);
  return row ?? a;
}

/** Worker: re-price contracts people hold / bots trade / recently made; settle expired ones that are still held. */
export async function repriceOptions() {
  const rows = await q<any>(`SELECT a.* FROM assets a WHERE a.asset_class='option' AND a.option_meta IS NOT NULL
                               AND (EXISTS (SELECT 1 FROM positions p WHERE p.asset_id=a.id AND p.quantity > 0)
                                 OR EXISTS (SELECT 1 FROM trading_bots b WHERE b.status='running' AND a.id = ANY(b.asset_ids))
                                 OR a.created_at > now() - interval '2 days') LIMIT 500`);
  let n = 0;
  for (const a of rows) { await priceOption(a).catch(() => {}); n++; }
  await settleExpired().catch(() => {});
  return n;
}

/** Expired contracts still held are closed at intrinsic value (paper: cash-settled). */
export async function settleExpired() {
  const held = await q<any>(`SELECT p.user_id, p.account_id, p.asset_id, p.quantity, a.symbol, a.option_meta FROM positions p JOIN assets a ON a.id=p.asset_id
                              WHERE a.asset_class='option' AND p.quantity > 0 AND (a.option_meta->>'expiry')::timestamptz < now()`);
  const { place } = await import("./engine/engine");
  for (const h of held) {
    const a = await one<any>("SELECT * FROM assets WHERE id=$1", [h.asset_id]);
    await priceOption(a); // intrinsic at expiry
    await place({ asset: { assetId: h.asset_id }, side: "sell", orderType: "market", quantity: Number(h.quantity), accountId: h.account_id, timeInForce: "gtc" } as any,
      { userId: h.user_id, source: "system", sourceRef: "option-expiry", idempotencyKey: `opt-exp:${h.asset_id}:${h.account_id}`, actor: { type: "system", id: "options" }, userConfirmed: true } as any).catch(() => {});
  }
  return held.length;
}

/**
 * Prompt → option trade. Returns a reply describing the contract plus the follow-up the normal pipeline runs on the
 * contract asset (so approvals, limits, skills/rules and paper/real money work exactly like any trade or bot).
 */
export async function optionCommand(userId: string, text: string): Promise<{ summary: string; followUp?: string; assetId?: string } | null> {
  const ask = await parseOptionText(text);
  if (!ask) return null;
  if (ask.side === "sell") {
    const pos = await q<any>(`SELECT a.id, a.name, p.quantity FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.user_id=$1 AND p.quantity > 0 AND a.asset_class='option'
                               AND upper(a.option_meta->>'underlying')=upper($2) AND a.option_meta->>'right'=$3 ${ask.strike ? "AND (a.option_meta->>'strike')::numeric = $4" : ""}
                              ORDER BY p.quantity DESC LIMIT 1`, ask.strike ? [userId, ask.underlying, ask.right, ask.strike] : [userId, ask.underlying, ask.right]);
    if (!pos.length) return { summary: `You don't hold any ${ask.underlying} ${ask.right}s to sell.` };
    const q2 = ask.qty && !ask.all ? Math.min(ask.qty, Number(pos[0].quantity)) : Number(pos[0].quantity);
    return { summary: `Selling ${q2} ${pos[0].name} contract${q2 === 1 ? "" : "s"}.`, followUp: `sell ${q2} shares`, assetId: pos[0].id };
  }
  const a = await ensureOption(ask.underlying, ask.expiry, ask.right, ask.strike, ask.strikePct);
  const m = a.option_meta, per = Number(a.last_price);
  const isBot = /\b(bot|loop|repeat|rinse|dip|every)\b/i.test(text);
  const qty = ask.qty ?? (ask.usd ? Math.max(1, Math.floor(ask.usd / per)) : 1);
  const be = m.right === "call" ? m.strike + per / MULT : m.strike - per / MULT;
  const summary = [
    `📄 ${a.name} (${a.symbol})`,
    `• Price: about $${(per / MULT).toFixed(2)} per share = $${per.toFixed(2)} per contract (100 shares). ${m.underlying} is $${Number(m.underlying_price).toFixed(2)} now; ${m.days_left} days to expiry.`,
    `• Break-even at expiry: ${m.underlying} ${m.right === "call" ? "above" : "below"} $${be.toFixed(2)}. Most you can lose buying it: what you pay.`,
    `• Estimated with Black-Scholes (volatility ${(Number(m.iv) * 100).toFixed(0)}%) — no live options feed is connected, so this is paper trading; real-money options need a broker with options support.`,
  ].join("\n");
  if (isBot) {
    const rest = text.replace(new RegExp(`\\b${ask.underlying}\\b`, "ig"), " ").replace(/\b(calls?|puts?|options?|contracts?|strike|expir\w*)\b/gi, " ").replace(/\$?\d+(?:\.\d+)?\s*[cp]\b/gi, " ").replace(/\s+/g, " ").trim();
    return { summary, followUp: rest || `make a bot that buys at a 10% dip and sells at a 20% increase, then repeat`, assetId: a.id };
  }
  return { summary, followUp: `buy ${qty} shares`, assetId: a.id };
}
