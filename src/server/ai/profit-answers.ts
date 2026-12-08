import "@/lib/server-only-shim";
import { q } from "../db";

/**
 * "What coins/stocks were my profits for the past hour?", "which coins made money today", "what did I profit on this week",
 * "biggest losers in the last 30 minutes" → every coin/stock sold in that window, with profit, wins and losses (sold only).
 */
const ASK = /\b(which|what|show|list|top|best|biggest|where)\b[^?]*\b(coins?|stocks?|tokens?|assets?|tickers?|symbols?|trades?)\b[^?]*\b(profit|profits|made|make|earn|earned|gain|gains|won|winners?|losers?|lost|loss|losses|p&l|pnl)\b|\b(profit|profits|made|gains?|losses|p&l|pnl)\b[^?]*\b(by|per|from|on)\s+(coin|stock|token|asset|ticker)/i;

export function isProfitByCoin(text: string) {
  const t = text.trim();
  // Only questions ("which…", "what…", "show…", "…?"), never commands like "make a bot that … sells at 3% profit".
  const question = /^(?:please\s+)?(which|what|show|list|tell|give|how|where|did|were|was)\b/i.test(t) || /\?\s*$/.test(t);
  if (!question || /\b(make|create|build|set up|bots?|buy|sell at|sells at|loop|repeat|rinse|take|cash out|withdraw|e-?wallets?)\b/i.test(t)) return false;
  return ASK.test(t) && !/\b(mimic|copied|wallet|auton)\b/i.test(t);
}

/** The time window the question asks about, in seconds (null = all time). */
export function windowOf(text: string): { secs: number | null; label: string } {
  const t = text.toLowerCase();
  const n = t.match(/\b(?:past|last|previous)\s+(\d+)\s*(min(?:ute)?s?|h(?:ou)?rs?|hours?|days?|weeks?|months?)\b/) ?? t.match(/\b(\d+)\s*(min(?:ute)?s?|h(?:ou)?rs?|hours?|days?|weeks?|months?)\b/);
  if (n) {
    const k = Number(n[1]), u = n[2];
    const secs = /^min/.test(u) ? k * 60 : /^h/.test(u) ? k * 3600 : /^d/.test(u) ? k * 86400 : /^w/.test(u) ? k * 604800 : k * 2592000;
    return { secs, label: `last ${k} ${/^min/.test(u) ? `minute${k === 1 ? "" : "s"}` : /^h/.test(u) ? `hour${k === 1 ? "" : "s"}` : /^d/.test(u) ? `day${k === 1 ? "" : "s"}` : /^w/.test(u) ? `week${k === 1 ? "" : "s"}` : `month${k === 1 ? "" : "s"}`}` };
  }
  if (/\b(past|last|this|previous)\s+hour\b|\bhourly\b/.test(t)) return { secs: 3600, label: "last hour" };
  if (/\b(past|last|this)\s+(half hour|30 ?min)/.test(t)) return { secs: 1800, label: "last 30 minutes" };
  if (/\btoday\b/.test(t)) return { secs: Math.max(60, Math.floor((Date.now() - new Date().setUTCHours(0, 0, 0, 0)) / 1000)), label: "today (since 00:00 UTC)" };
  if (/\byesterday\b|\b24 ?h|\bday\b/.test(t)) return { secs: 86400, label: "last 24 hours" };
  if (/\b(this|past|last)\s+week\b|\b7 ?d/.test(t)) return { secs: 604800, label: "last 7 days" };
  if (/\b(this|past|last)\s+month\b|\b30 ?d/.test(t)) return { secs: 2592000, label: "last 30 days" };
  if (/\ball[- ]time\b|\bever\b|\btotal\b/.test(t)) return { secs: null, label: "all time" };
  return { secs: 86400, label: "last 24 hours" };
}

const usd = (n: number) => `${n < 0 ? "−" : "+"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function profitByCoin(userId: string, text: string): Promise<string | null> {
  if (!isProfitByCoin(text)) return null;
  const w = windowOf(text);
  const losers = /\b(losers?|lost|loss|losses|worst)\b/i.test(text) && !/\b(profit|winners?|made|gains?)\b/i.test(text);
  const rows = await q<any>(
    `SELECT a.symbol, a.asset_class, COUNT(*)::int AS sales, COUNT(*) FILTER (WHERE o.realized_pnl > 0)::int AS wins, COUNT(*) FILTER (WHERE o.realized_pnl < 0)::int AS losses,
            COALESCE(SUM(o.realized_pnl),0) AS net, COALESCE(SUM(o.realized_pnl) FILTER (WHERE o.realized_pnl > 0),0) AS won, COALESCE(SUM(o.realized_pnl) FILTER (WHERE o.realized_pnl < 0),0) AS lost,
            MAX(o.realized_pnl) AS best, array_agg(DISTINCT o.source) AS sources
       FROM orders o JOIN assets a ON a.id=o.asset_id
      WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled') ${w.secs ? "AND o.updated_at > now() - make_interval(secs => $2)" : ""}
      GROUP BY a.symbol, a.asset_class ORDER BY net ${losers ? "ASC" : "DESC"}`, w.secs ? [userId, w.secs] : [userId]);
  if (!rows.length) return `Nothing was sold in the ${w.label}, so there's no profit or loss from sold trades yet (coins you still hold aren't counted).`;
  const tot = rows.reduce((s, r) => s + Number(r.net), 0), won = rows.reduce((s, r) => s + Number(r.won), 0), lost = rows.reduce((s, r) => s + Number(r.lost), 0);
  const sales = rows.reduce((s, r) => s + r.sales, 0), wins = rows.reduce((s, r) => s + r.wins, 0);
  const SRC: Record<string, string> = { bot: "bots", copy: "Mimic", auto: "auto", agent: "AI bots", allsee: "AllSee", prompt: "you", manual: "you", conditional: "conditional", signal: "signals", shortcut: "shortcuts" };
  const line = (r: any) => `• ${r.symbol}: ${usd(Number(r.net))} (${r.wins} won ${usd(Number(r.won))}${r.losses ? `, ${r.losses} lost ${usd(Number(r.lost))}` : ""}) · by ${[...new Set((r.sources ?? []).map((s: string) => SRC[s] ?? s))].join(", ")}`;
  const crypto = rows.filter((r) => r.asset_class === "crypto"), stocks = rows.filter((r) => r.asset_class !== "crypto");
  const part = (title: string, list: any[]) => list.length ? [`${title} (${usd(list.reduce((s, r) => s + Number(r.net), 0))}):`, ...list.slice(0, 12).map(line), ...(list.length > 12 ? [`  …and ${list.length - 12} more`] : [])] : [];
  const winners = rows.filter((r) => Number(r.net) > 0);
  return [
    `${losers ? "Losses" : "Profit"} by coin/stock, ${w.label} (sold trades only): ${usd(tot)} from ${sales} sale${sales === 1 ? "" : "s"} — ${wins} won ${usd(won)}, ${sales - wins} lost/flat ${usd(lost)}.`,
    winners.length && !losers ? `Made money on ${winners.length} of ${rows.length}: ${winners.slice(0, 5).map((r) => `${r.symbol} ${usd(Number(r.net))}`).join(", ")}.` : "",
    "",
    ...part("Coins/crypto", crypto), ...(crypto.length && stocks.length ? [""] : []), ...part("Stocks", stocks),
    "",
    "Coins you still hold aren't counted until they're sold. Ask “…for today”, “…this week” or “biggest losers in the last hour” for other windows.",
  ].filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== "")).join("\n");
}
