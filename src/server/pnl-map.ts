import "@/lib/server-only-shim";
import { one, q } from "./db";

/**
 * Profit map: the whole truth per source × time frame. Every cell has the net result of sold trades AND what the
 * winners made and the losers lost (so a small net can't hide a big loss), win/loss counts and fees. A separate
 * "still held" block shows what open positions are up or down right now (not sold, so not in the grid), including
 * coins whose price is stuck (value unknown), so nothing is left out.
 */
const FRAMES: [string, number | null][] = [["1m", 60], ["15m", 900], ["30m", 1800], ["1h", 3600], ["6h", 21_600], ["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000], ["All", null]];
const LABEL: Record<string, string> = { all: "All trades", bot: "Bots", agent: "AI bots", auton: "Auton", prompt: "Prompts", auto: "Auto trading", modo: "Modo", copy: "Mimic", signal: "Signals", shortcut: "Shortcuts", manual: "You (manual)", conditional: "Conditional orders", system: "Merod" };
const ORDER = ["all", "bot", "agent", "auton", "prompt", "auto", "modo", "copy", "signal", "shortcut", "manual", "conditional", "system"];
const r2 = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;

export async function profitMap(userId: string) {
  const cols = FRAMES.map(([, s], i) => {
    const f = s == null ? "" : ` FILTER (WHERE updated_at >= now() - make_interval(secs => ${s}))`;
    const fa = (extra: string) => s == null ? ` FILTER (WHERE ${extra})` : ` FILTER (WHERE updated_at >= now() - make_interval(secs => ${s}) AND ${extra})`;
    return `COALESCE(SUM(realized_pnl)${f},0) AS p${i}, COUNT(*)${f}::int AS n${i},
      COALESCE(SUM(realized_pnl)${fa("realized_pnl > 0")},0) AS g${i}, COALESCE(SUM(realized_pnl)${fa("realized_pnl < 0")},0) AS l${i},
      COUNT(*)${fa("realized_pnl > 0")}::int AS w${i}, COUNT(*)${fa("realized_pnl < 0")}::int AS x${i}, COALESCE(SUM(fees_usd)${f},0) AS f${i}`;
  }).join(", ");
  const base = `FROM orders o WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled')`;
  const [bySrc, all, auton, held] = await Promise.all([
    q<any>(`SELECT CASE WHEN o.source='auto' AND o.idempotency_key LIKE 'modo-%' THEN 'modo' ELSE o.source END AS k, ${cols} ${base} GROUP BY 1`, [userId]),
    q<any>(`SELECT 'all' AS k, ${cols} ${base}`, [userId]),
    q<any>(`SELECT 'auton' AS k, ${cols} ${base} AND ((o.source='bot' AND o.source_ref IN (SELECT ref_id FROM auton_assets WHERE user_id=$1 AND kind IN ('bot','managed_bot')))
              OR (o.source='agent' AND o.source_ref IN (SELECT ref_id FROM auton_assets WHERE user_id=$1 AND kind='agent')))`, [userId]).catch(() => []),
    // Open positions marked at the last price. Stuck prices (6h+ old) are counted separately: their value isn't reliable.
    q<any>(`SELECT a.symbol, a.asset_class, p.quantity, p.avg_cost, a.last_price, a.price_updated_at, t.kind AS book
              FROM positions p JOIN assets a ON a.id=p.asset_id JOIN trading_accounts t ON t.id=p.account_id
             WHERE p.user_id=$1 AND p.quantity > 0`, [userId]),
  ]);
  const rows = [...all, ...bySrc, ...auton]
    .filter((r) => r.k === "all" || r.n8 > 0)
    .sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k))
    .map((r) => ({ key: r.k, label: LABEL[r.k] ?? r.k, cells: FRAMES.map((_, i) => ({
      profit: r2(r[`p${i}`]), sold: r[`n${i}`] ?? 0, gains: r2(r[`g${i}`]), losses: r2(r[`l${i}`]), wins: r[`w${i}`] ?? 0, losers: r[`x${i}`] ?? 0, fees: r2(r[`f${i}`]),
    })) }));
  const now = Date.now();
  let up = 0, down = 0, cost = 0, value = 0, stuck = 0, stuckCost = 0, count = 0;
  for (const h of held) {
    const qty = Number(h.quantity), c = qty * Number(h.avg_cost ?? 0), px = Number(h.last_price ?? 0);
    const old = !h.price_updated_at || now - new Date(h.price_updated_at).getTime() > 6 * 3600_000 || !(px > 0);
    count++;
    if (old) { stuck++; stuckCost += c; continue; }
    const v = qty * px, d = v - c;
    cost += c; value += v; if (d >= 0) up += d; else down += d;
  }
  return ({
    frames: FRAMES.map(([l]) => l), rows, at: new Date().toISOString(),
    held: { positions: count, cost: r2(cost), value: r2(value), unrealized: r2(value - cost), up: r2(up), down: r2(down), stuck, stuckCost: r2(stuckCost) },
  });
}

/**
 * Real profit only (sold trades, no coin/stock value) for each time frame, plus an optional extra window (?seconds=).
 * Each frame has the net AND what winners made / losers lost, so a net figure never hides the losses.
 */
const FRAMES2: [string, number | null][] = [["1m", 60], ["15m", 900], ["30m", 1800], ["1h", 3600], ["6h", 21_600], ["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000], ["All time", null]];
const r2b = (n: unknown) => Math.round(Number(n ?? 0) * 100) / 100;
export async function profitFrames(userId: string, extra: number) {
  const frames = [...FRAMES2];
  if (Number.isFinite(extra) && extra >= 60 && !frames.some(([, s]) => s === Math.round(extra))) frames.push(["selected", Math.round(Math.min(extra, 10 * 365 * 86_400))]);
  const cols = frames.map(([, s], i) => {
    const w = (extra: string) => s == null ? (extra ? ` FILTER (WHERE ${extra})` : "") : ` FILTER (WHERE updated_at >= now() - make_interval(secs => ${s})${extra ? ` AND ${extra}` : ""})`;
    return `COALESCE(SUM(realized_pnl)${w("")},0) AS p${i}, COUNT(*)${w("")}::int AS n${i}, COUNT(*)${w("realized_pnl > 0")}::int AS w${i}, COUNT(*)${w("realized_pnl < 0")}::int AS x${i},
      COALESCE(SUM(realized_pnl)${w("realized_pnl > 0")},0) AS g${i}, COALESCE(SUM(realized_pnl)${w("realized_pnl < 0")},0) AS l${i}`;
  }).join(", ");
  const [r, split] = await Promise.all([
    one<any>(`SELECT ${cols} FROM orders WHERE user_id=$1 AND side='sell' AND status IN ('filled','partially_filled')`, [userId]),
    // Coins/crypto vs stocks (ETFs count as stocks).
    q<any>(`SELECT k, ${cols} FROM (SELECT o.realized_pnl, o.updated_at, CASE WHEN a.asset_class='crypto' THEN 'crypto' ELSE 'stocks' END AS k
              FROM orders o JOIN assets a ON a.id=o.asset_id WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled')) t GROUP BY k`, [userId]),
  ]);
  const frame = (row: any, i: number) => ({ profit: r2b(row?.[`p${i}`]), sold: row?.[`n${i}`] ?? 0, won: row?.[`w${i}`] ?? 0, lost: row?.[`x${i}`] ?? 0, gains: r2b(row?.[`g${i}`]), losses: r2b(row?.[`l${i}`]) });
  const cr = split.find((x) => x.k === "crypto"), st = split.find((x) => x.k === "stocks");
  return ({ frames: frames.map(([label, seconds], i) => ({ label, seconds, ...frame(r, i), crypto: frame(cr, i), stocks: frame(st, i) })) });
}
