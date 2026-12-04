import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

/** Mimic profit from SOLD trades only (coins still held don't count), per copied wallet / trader and in total. */
export const GET = route(async () => {
  const u = await requireUser();
  const W = [["1h", "1 hour"], ["24h", "24 hours"], ["7d", "7 days"], ["all", "100 years"]] as const;
  const cols = W.map(([k, iv]) => `COALESCE(SUM(o.realized_pnl) FILTER (WHERE o.updated_at > now() - interval '${iv}'),0) AS p_${k},
      COUNT(*) FILTER (WHERE o.updated_at > now() - interval '${iv}')::int AS n_${k},
      COUNT(*) FILTER (WHERE o.updated_at > now() - interval '${iv}' AND o.realized_pnl > 0)::int AS w_${k}`).join(",");
  const rows = await q<any>(
    `SELECT o.source_ref AS id, MAX(f.label) AS label, MAX(f.wallet_address) AS wallet, MAX(f.status) AS status, bool_or(o.is_paper) AS paper, ${cols}
       FROM orders o LEFT JOIN copy_follows f ON f.id::text = o.source_ref
      WHERE o.user_id=$1 AND o.source='copy' AND o.side='sell' AND o.status IN ('filled','partially_filled')
      GROUP BY o.source_ref ORDER BY COALESCE(SUM(o.realized_pnl),0) DESC LIMIT 300`, [u.id]);
  const pick = (r: any) => Object.fromEntries(W.map(([k]) => [k, { profit: Math.round(Number(r[`p_${k}`]) * 100) / 100, sales: r[`n_${k}`], wins: r[`w_${k}`] }]));
  const items = rows.map((r) => ({ id: r.id, label: r.label || (r.wallet ? `${r.wallet.slice(0, 4)}…${r.wallet.slice(-4)}` : "Merod trader"), wallet: r.wallet, status: r.status, paper: r.paper, windows: pick(r) }));
  const total = Object.fromEntries(W.map(([k]) => [k, items.reduce((a, x: any) => ({ profit: a.profit + x.windows[k].profit, sales: a.sales + x.windows[k].sales, wins: a.wins + x.windows[k].wins }), { profit: 0, sales: 0, wins: 0 })]));
  return ok({ items, total });
});
