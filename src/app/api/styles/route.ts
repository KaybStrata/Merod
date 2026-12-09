import { ok, memoGet } from "@/server/http";
import { requireUser } from "@/server/auth";
import { one } from "@/server/db";

/** Live status of every trading style, for the Trading styles launcher (cheap; reused for 10s). */
export const GET = memoGet("styles", 10_000, async () => {
  const u = await requireUser();
  const safe = <T,>(p: Promise<T>) => p.catch(() => null as any);
  const [allsee, auton, auto, bots, mimic, tomo] = await Promise.all([
    safe(one<any>("SELECT bool_or(active OR top20_active) AS on, (SELECT count(*)::int FROM allsee_trades t WHERE t.user_id=$1 AND t.status='open') AS open FROM allsee_settings WHERE user_id=$1", [u.id])),
    safe(one<any>("SELECT active AS on FROM auton_settings WHERE user_id=$1", [u.id])),
    safe(one<any>("SELECT enabled AS on FROM auto_trading WHERE user_id=$1", [u.id])),
    safe(one<any>("SELECT count(*) FILTER (WHERE status='running')::int AS running, count(*)::int AS total FROM trading_bots WHERE user_id=$1", [u.id])),
    safe(one<any>("SELECT count(*) FILTER (WHERE status='active')::int AS active FROM copy_follows WHERE follower_id=$1", [u.id])),
    safe(one<any>("SELECT active AS on FROM advisor_settings WHERE user_id=$1", [u.id])),
  ]);
  return ok({
    owner: u.role === "super_admin",
    allsee: { on: !!allsee?.on, open: allsee?.open ?? 0 },
    auton: { on: !!auton?.on },
    auto: { on: !!auto?.on },
    bots: { running: bots?.running ?? 0, total: bots?.total ?? 0 },
    mimic: { active: mimic?.active ?? 0 },
    tomo: { on: !!tomo?.on },
  });
});
