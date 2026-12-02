import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { one } from "@/server/db";

/** Real profit only (sold trades, no coin/stock value) for each time frame, plus an optional extra window (?seconds=). */
const FRAMES: [string, number | null][] = [["1m", 60], ["15m", 900], ["30m", 1800], ["1h", 3600], ["6h", 21_600], ["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000], ["All time", null]];
export const GET = route(async (req) => {
  const u = await requireUser();
  const extra = Number(new URL(req.url).searchParams.get("seconds"));
  const frames = [...FRAMES];
  if (Number.isFinite(extra) && extra >= 60 && !frames.some(([, s]) => s === Math.round(extra))) frames.push(["selected", Math.round(Math.min(extra, 10 * 365 * 86_400))]);
  const cols = frames.map(([, s], i) => s == null
    ? `COALESCE(SUM(realized_pnl),0) AS p${i}, COUNT(*)::int AS n${i}, COUNT(*) FILTER (WHERE realized_pnl > 0)::int AS w${i}`
    : `COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at >= now() - make_interval(secs => ${s})),0) AS p${i}, COUNT(*) FILTER (WHERE updated_at >= now() - make_interval(secs => ${s}))::int AS n${i}, COUNT(*) FILTER (WHERE updated_at >= now() - make_interval(secs => ${s}) AND realized_pnl > 0)::int AS w${i}`).join(", ");
  const r = await one<any>(`SELECT ${cols} FROM orders WHERE user_id=$1 AND side='sell' AND status IN ('filled','partially_filled')`, [u.id]);
  return ok({ frames: frames.map(([label, seconds], i) => ({ label, seconds, profit: Math.round(Number(r?.[`p${i}`] ?? 0) * 100) / 100, sold: r?.[`n${i}`] ?? 0, won: r?.[`w${i}`] ?? 0 })) });
});
