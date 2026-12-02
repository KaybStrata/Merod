import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

/**
 * Profit map: real profit only (sold trades, no coin/stock value), per source × time frame.
 * Rows: all trades, bots, AI bots, Auton, prompts, auto trading, Modo, Mimic, signals, shortcuts, your own orders.
 */
const FRAMES: [string, number | null][] = [["1m", 60], ["15m", 900], ["30m", 1800], ["1h", 3600], ["6h", 21_600], ["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000], ["All", null]];
const LABEL: Record<string, string> = { all: "All trades", bot: "Bots", agent: "AI bots", auton: "Auton", prompt: "Prompts", auto: "Auto trading", modo: "Modo", copy: "Mimic", signal: "Signals", shortcut: "Shortcuts", manual: "You (manual)", conditional: "Conditional orders", system: "Merod" };
const ORDER = ["all", "bot", "agent", "auton", "prompt", "auto", "modo", "copy", "signal", "shortcut", "manual", "conditional", "system"];

export const GET = route(async () => {
  const u = await requireUser();
  const cols = FRAMES.map(([, s], i) => s == null
    ? `COALESCE(SUM(realized_pnl),0) AS p${i}, COUNT(*)::int AS n${i}`
    : `COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at >= now() - make_interval(secs => ${s})),0) AS p${i}, COUNT(*) FILTER (WHERE updated_at >= now() - make_interval(secs => ${s}))::int AS n${i}`).join(", ");
  const base = `FROM orders o WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled')`;
  const [bySrc, all, auton] = await Promise.all([
    q<any>(`SELECT CASE WHEN o.source='auto' AND o.idempotency_key LIKE 'modo-%' THEN 'modo' ELSE o.source END AS k, ${cols} ${base} GROUP BY 1`, [u.id]),
    q<any>(`SELECT 'all' AS k, ${cols} ${base}`, [u.id]),
    q<any>(`SELECT 'auton' AS k, ${cols} ${base} AND ((o.source='bot' AND o.source_ref IN (SELECT ref_id FROM auton_assets WHERE user_id=$1 AND kind IN ('bot','managed_bot')))
              OR (o.source='agent' AND o.source_ref IN (SELECT ref_id FROM auton_assets WHERE user_id=$1 AND kind='agent')))`, [u.id]).catch(() => []),
  ]);
  const rows = [...all, ...bySrc, ...auton]
    .filter((r) => r.k === "all" || r.n8 > 0)
    .sort((a, b) => ORDER.indexOf(a.k) - ORDER.indexOf(b.k))
    .map((r) => ({ key: r.k, label: LABEL[r.k] ?? r.k, cells: FRAMES.map((_, i) => ({ profit: Math.round(Number(r[`p${i}`] ?? 0) * 100) / 100, sold: r[`n${i}`] ?? 0 })) }));
  return ok({ frames: FRAMES.map(([l]) => l), rows, at: new Date().toISOString() });
});
