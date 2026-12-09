import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { q } from "@/server/db";
import { cached, bust } from "@/server/cache";
import { HttpError } from "@/server/errors";
import { BotConfigSchema, createBot } from "@/server/bots/service";
import { getStrategy } from "@/server/bots/strategies";

export const GET = route(async () => {
  const u = await requireUser();
  // Cached a few seconds (several panels ask at once); stats come from one pass over this user's bot orders.
  const bots = await cached(`bots:${u.id}`, 5_000, () => q<any>(
    `WITH st AS (
        SELECT o.source_ref,
               count(*) FILTER (WHERE o.status='filled')::int AS filled_orders,
               count(*) FILTER (WHERE o.status='filled' AND o.side='sell' AND o.realized_pnl > 0)::int AS wins,
               count(*) FILTER (WHERE o.status='filled' AND o.side='sell' AND o.realized_pnl < 0)::int AS losses,
               COALESCE(SUM(o.filled_quantity*o.avg_fill_price) FILTER (WHERE o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '24 hours'),0) AS volume_24h
          FROM orders o WHERE o.user_id=$1 AND o.source='bot' GROUP BY o.source_ref),
      lf AS (
        SELECT DISTINCT ON (o.source_ref) o.source_ref, json_build_object('side', o.side, 'filled_quantity', o.filled_quantity, 'avg_fill_price', o.avg_fill_price, 'updated_at', o.updated_at, 'symbol', a.symbol) AS last_fill
          FROM orders o JOIN assets a ON a.id=o.asset_id WHERE o.user_id=$1 AND o.source='bot' AND o.status='filled' ORDER BY o.source_ref, o.updated_at DESC)
     SELECT b.*, s.name AS strategy_name, t.label AS account_label,
            (SELECT array_agg(a.symbol) FROM assets a WHERE a.id = ANY(b.asset_ids)) AS symbols,
            (SELECT row_to_json(l) FROM (SELECT level, message, created_at FROM bot_activity_logs WHERE bot_id=b.id ORDER BY id DESC LIMIT 1) l) AS last_log,
            COALESCE(st.filled_orders,0) AS filled_orders, COALESCE(st.wins,0) AS wins, COALESCE(st.losses,0) AS losses, COALESCE(st.volume_24h,0) AS volume_24h, lf.last_fill
       FROM trading_bots b JOIN bot_strategies s ON s.id=b.strategy_id JOIN trading_accounts t ON t.id=b.account_id
       LEFT JOIN st ON st.source_ref=b.id::text LEFT JOIN lf ON lf.source_ref=b.id::text
      WHERE b.user_id=$1 ORDER BY (b.status='running') DESC, b.updated_at DESC`, [u.id]));
  return ok({ bots });
});

export const POST = route(async (req) => {
  const u = await requireUser();
  const cfg = await parse(req, BotConfigSchema);
  if (!getStrategy(cfg.strategyId)) throw new HttpError(400, "Unknown strategy");
  try { const bot = await createBot(u.id, cfg, "user"); bust(`bots:${u.id}`); return ok({ bot }); }
  catch (e: any) { if (e instanceof HttpError) throw e; throw new HttpError(400, e.message); }
});
