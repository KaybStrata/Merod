import { requireUser } from "@/server/auth";
import { ok, route, memoGet } from "@/server/http";
import { q, one } from "@/server/db";
import { HttpError } from "@/server/errors";
import { investedPaper } from "@/server/review/invested";

/**
 * Portfolio value over any window (presets like 1m…1Y, or ?seconds= for a custom length).
 * Recorded portfolio_snapshots are used only when they cover the whole window (they reflect true past holdings);
 * otherwise the series is estimated from price bars × CURRENT holdings + cash (and labelled as estimated).
 * The last point is always the live value from current prices.
 */
const PRESETS: Record<string, number> = {
  "1m": 60, "15m": 900, "30m": 1800, "1h": 3600, "3h": 10_800, "6h": 21_600, "12h": 43_200,
  "1D": 86_400, "1W": 604_800, "1M": 2_592_000, "3M": 7_776_000, "1Y": 31_536_000, ALL: 315_360_000,
};

export const GET = memoGet("pf-history", 10000, async (req) => {
  const u = await requireUser();
  const sp = new URL(req.url).searchParams;
  const range = sp.get("range") ?? "1M";
  const nowSec = Math.floor(Date.now() / 1000);
  // Zoomed-in chart: ?from=&to= (epoch seconds) asks for exactly that window, at a resolution that fits its length.
  const zFrom = Number(sp.get("from")), zTo = Number(sp.get("to"));
  const zoomed = Number.isFinite(zFrom) && Number.isFinite(zTo) && zFrom > 0 && zTo > zFrom;
  const end = zoomed ? Math.min(nowSec, Math.ceil(zTo)) : nowSec;
  const secs = zoomed ? Math.max(60, end - Math.floor(zFrom)) : sp.get("seconds") ? Math.floor(Number(sp.get("seconds"))) : PRESETS[range] ?? PRESETS["1M"];
  if (!(secs >= 60 && secs <= 315_360_000)) throw new HttpError(400, "Pick a window between 1 minute and 10 years");
  const now = end, start = end - secs, live = end >= nowSec - 60;

  // Live value right now.
  const cash = Number((await q<any>("SELECT COALESCE(SUM(cash_balance),0) AS c FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u.id]))[0].c);
  const holdings = await q<any>(
    `SELECT p.asset_id, SUM(p.quantity) AS quantity, MAX(a.last_price) AS px FROM positions p JOIN trading_accounts t ON t.id=p.account_id JOIN assets a ON a.id=p.asset_id
      WHERE p.user_id=$1 AND t.kind='paper' AND p.quantity>0 GROUP BY p.asset_id`, [u.id]);
  const liveValue = cash + holdings.reduce((s, h) => s + Number(h.quantity) * Number(h.px ?? 0), 0);
  // Break-even: what you put in (shared with the Review).
  const breakEven = (await investedPaper(u.id)) || null;

  // 1) Recorded snapshots, if they reach back to the start of the window.
  const snaps = await q<any>(
    `SELECT extract(epoch from ts)::bigint AS time, total_value AS value FROM portfolio_snapshots
      WHERE user_id=$1 AND is_paper AND ts >= to_timestamp($2) AND ts <= to_timestamp($3) ORDER BY ts`, [u.id, start, end]);
  const before = await q<any>("SELECT total_value AS value FROM portfolio_snapshots WHERE user_id=$1 AND is_paper AND ts < to_timestamp($2) ORDER BY ts DESC LIMIT 1", [u.id, start]);
  // Windows up to 6h use 1-minute price bars (snapshots are only every 5 minutes, too coarse for 1m–6h views).
  const resolution = secs <= 21_600 ? 60 : secs <= 2 * 86_400 ? 300 : secs <= 60 * 86_400 ? 3600 : 86_400;
  // Paper fills in the window, for the trade dots and hover readout on the chart.
  const trades = (await q<any>(
    `SELECT x.id, extract(epoch from x.executed_at)::bigint AS time, o.side, o.source, x.quantity, x.price, x.fee_usd, o.realized_pnl, a.symbol
       FROM executions x JOIN orders o ON o.id=x.order_id JOIN assets a ON a.id=o.asset_id
      WHERE o.user_id=$1 AND o.is_paper AND x.executed_at >= to_timestamp($2) AND x.executed_at <= to_timestamp($3) ORDER BY x.executed_at DESC LIMIT 500`, [u.id, start, end]))
    .reverse().map((t) => ({ id: t.id, time: Number(t.time), side: t.side, source: t.source, symbol: t.symbol, quantity: Number(t.quantity), price: Number(t.price),
      usd: Number(t.quantity) * Number(t.price), feeUsd: Number(t.fee_usd), realizedPnl: t.side === "sell" ? Number(t.realized_pnl) : null }));
  if (resolution > 60 && before.length && snaps.length >= 2) {
    const points = [{ time: start, value: Number(before[0].value) }, ...snaps.map((s) => ({ time: Number(s.time), value: Number(s.value) })), ...(live ? [{ time: now, value: liveValue }] : [])];
    // Money you added or took out isn't profit or loss: points before a deposit/withdrawal are shifted by it, so a
    // $1M paper top-up doesn't show as a $1M gain.
    const flows = await q<any>(`SELECT extract(epoch from created_at)::bigint AS time, CASE WHEN direction='deposit' THEN amount_usd ELSE -amount_usd END AS amt
                                  FROM funding_requests WHERE user_id=$1 AND rail='paper' AND status='completed' AND created_at >= to_timestamp($2) AND created_at <= to_timestamp($3)`, [u.id, start, end]).catch(() => []);
    for (const f of flows) for (const pt of points) if (pt.time < Number(f.time)) pt.value += Number(f.amt);
    const deposits = flows.reduce((a: number, f: any) => a + Number(f.amt), 0);
    return ok({ range, seconds: secs, points: dedupe(points), trades, breakEven, estimated: false, resolutionSec: 300, deposits: deposits || undefined });
  }

  // 2) Estimate from price bars × current holdings (+ cash).
  const tf = resolution === 60 ? "1m" : resolution === 300 ? "5m" : resolution === 3600 ? "1h" : "1d";
  // Each coin's price is carried forward between its own bars: a coin with no bar at some minute still counts at its
  // last known price (before, those minutes left the coin out entirely and the line dropped to cash only).
  const perAsset: { qty: number; px: number; bars: { t: number; c: number }[] }[] = [];
  const times = new Set<number>();
  for (const h of holdings) {
    const bars = (await q<any>(
      `SELECT extract(epoch from ts)::bigint AS time, close FROM price_bars WHERE asset_id=$1 AND timeframe=$2 AND ts >= to_timestamp($3) - make_interval(secs => $4) AND ts <= to_timestamp($5) ORDER BY ts`,
      [h.asset_id, tf, start, resolution, end])).map((b) => ({ t: Math.max(Number(b.time), start), c: Number(b.close) })).filter((b) => b.c > 0);
    for (const b of bars) times.add(b.t);
    perAsset.push({ qty: Number(h.quantity), px: Number(h.px ?? 0), bars });
  }
  const sortedTimes = [...times].sort((a, b) => a - b);
  const idx = perAsset.map(() => -1);
  let points = sortedTimes.map((time) => {
    let v = cash;
    perAsset.forEach((a, k) => {
      while (idx[k] + 1 < a.bars.length && a.bars[idx[k] + 1].t <= time) idx[k]++;
      // Before its first bar, a coin counts at its first known price (or today's price if it has no bars at all).
      const px = idx[k] >= 0 ? a.bars[idx[k]].c : a.bars[0]?.c ?? a.px;
      v += px * a.qty;
    });
    return { time, value: v };
  });
  if (!points.length || points[0].time > start) points.unshift({ time: start, value: points[0]?.value ?? liveValue });
  if (live) points.push({ time: now, value: liveValue });
  return ok({ range, seconds: secs, points: dedupe(points), trades, breakEven, estimated: holdings.length > 0, resolutionSec: resolution,
    note: holdings.length ? "Estimated from current holdings × historical prices; not a record of past balances." : undefined });
});

function dedupe(points: { time: number; value: number }[]) {
  const seen = new Map<number, number>();
  for (const p of points) seen.set(p.time, p.value);
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time, value }));
}
