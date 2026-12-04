import "@/lib/server-only-shim";
import pg from "pg";
import { env } from "./env";
import { sslFor } from "./db";

/**
 * Database upkeep the worker runs on its own.
 *
 * 1. Stuck queries: a query left running for minutes (e.g. from a container that was replaced mid-query) stops
 *    Postgres from cleaning up old row versions, so busy tables like trading_bots swell to gigabytes and every
 *    screen slows down. Anything active for more than 3 minutes is cancelled (vacuums are left alone).
 * 2. Bloated small tables: when a table holds far more dead rows than live ones, it is rewritten (VACUUM FULL)
 *    with a short lock timeout so it never queues behind live traffic for long.
 */
async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: env.databaseUrl, ssl: sslFor(env.databaseUrl) });
  await c.connect();
  try { return await fn(c); } finally { await c.end().catch(() => {}); }
}

export async function cancelStuckQueries(maxSeconds = 180) {
  return withClient(async (c) => {
    const r = await c.query(
      `SELECT pid, pg_cancel_backend(pid) AS cancelled, round(extract(epoch FROM now()-query_start))::int AS secs, left(query, 80) AS q
         FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active'
          AND backend_type = 'client backend' AND query_start < now() - make_interval(secs => $1)
          AND query NOT ILIKE '%vacuum%' AND query NOT ILIKE '%create index%'`, [maxSeconds]);
    // Cancelled queries that ignore the cancel (or idle-in-transaction ones holding snapshots) are ended outright.
    await c.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'
          AND ((state = 'active' AND query_start < now() - make_interval(secs => $1 * 2) AND query NOT ILIKE '%vacuum%' AND query NOT ILIKE '%create index%')
            OR (state LIKE 'idle in transaction%' AND state_change < now() - interval '5 minutes'))`, [maxSeconds]);
    for (const x of r.rows) console.warn(`[maintenance] cancelled a query stuck for ${x.secs}s: ${x.q}`);
    return r.rows.length;
  });
}

export async function shrinkBloatedTables() {
  // Old snapshots would keep the dead rows alive through the rewrite, so clear stuck queries first.
  await cancelStuckQueries().catch(() => 0);
  return withClient(async (c) => {
    await c.query("SET statement_timeout = '10min'; SET lock_timeout = '3s'");
    // Tables with mostly dead rows, or far bigger on disk than their live rows need (space freed by a plain vacuum
    // stays allocated, and full scans still read every empty page).
    const { rows } = await c.query(
      `SELECT relname FROM pg_stat_user_tables
        WHERE schemaname = 'public' AND n_live_tup < 100000
          AND ((n_dead_tup > 5000 AND n_dead_tup > n_live_tup * 5)
            OR (pg_total_relation_size(relid) > 20 * 1024 * 1024 AND pg_total_relation_size(relid) / GREATEST(n_live_tup, 1) > 100 * 1024))
        ORDER BY pg_total_relation_size(relid) DESC LIMIT 10`);
    const done: string[] = [];
    for (const r of rows) {
      const t = String(r.relname).replace(/"/g, "");
      // Busy tables (bots tick every half second) need a gap between short queries to take the lock: try a few times.
      let ok = false, last = "";
      for (let k = 0; k < 10 && !ok; k++) {
        try {
          const t0 = Date.now();
          await c.query(`VACUUM (FULL, ANALYZE) "${t}"`);
          ok = true; done.push(t);
          console.log(`[maintenance] rewrote ${t} in ${Date.now() - t0}ms`);
        } catch (e: any) { last = String(e?.message ?? e).slice(0, 120); await new Promise((res) => setTimeout(res, 1500)); }
      }
      if (!ok) {
        await c.query(`VACUUM (ANALYZE) "${t}"`).catch(() => {});
        console.warn(`[maintenance] ${t}: ${last} — ran a plain vacuum instead, will retry`);
      }
    }
    return done;
  });
}

/**
 * Diagnostic: the biggest paper sells of the last 2 days, with what they were bought at, so impossible fills
 * (a glitched price tick) show up in the worker log. Trading data only — no keys or personal details.
 */
export async function logOutlierPaperSells() {
  const { q } = await import("./db");
  const rows = await q<any>(
    `SELECT o.id, o.created_at, o.source, o.realized_pnl, o.filled_quantity, o.avg_fill_price, a.symbol, a.venue, a.price_source, a.last_price,
            (SELECT avg_cost FROM positions p WHERE p.account_id=o.account_id AND p.asset_id=o.asset_id) AS avg_cost_now,
            (SELECT MIN(b.avg_fill_price) || '..' || MAX(b.avg_fill_price) FROM orders b WHERE b.account_id=o.account_id AND b.asset_id=o.asset_id AND b.side='buy' AND b.status IN ('filled','partially_filled') AND b.created_at > now() - interval '3 days') AS buy_px
       FROM orders o JOIN assets a ON a.id=o.asset_id
      WHERE o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '2 days' AND o.realized_pnl > 1000
      ORDER BY o.realized_pnl DESC LIMIT 25`);
  for (const r of rows) console.warn(`[outlier-sell] ${r.created_at.toISOString?.() ?? r.created_at} ${r.symbol}/${r.venue} src=${r.source} pnl=${Number(r.realized_pnl).toFixed(2)} qty=${r.filled_quantity} sellPx=${r.avg_fill_price} buyPx=${r.buy_px} lastPx=${r.last_price} priceSrc=${r.price_source} id=${r.id}`);
  console.warn(`[outlier-sell] ${rows.length} paper sells over $1,000 profit in 2 days`);
  // Biggest paper losses in the last 2 hours, and what the bad-price correction (migration 077) changed.
  const losses = await q<any>(
    `SELECT o.updated_at, o.created_at, o.source, o.realized_pnl, o.filled_quantity, o.avg_fill_price, a.symbol, a.last_price, (o.checks @> '[{"name":"price_corrected"}]') AS corrected
       FROM orders o JOIN assets a ON a.id=o.asset_id
      WHERE o.is_paper AND o.side='sell' AND o.updated_at > now() - interval '2 hours' AND o.realized_pnl < -500 ORDER BY o.realized_pnl LIMIT 15`);
  for (const r of losses) console.warn(`[big-loss] upd=${new Date(r.updated_at).toISOString()} made=${new Date(r.created_at).toISOString()} ${r.symbol} src=${r.source} pnl=${Number(r.realized_pnl).toFixed(2)} qty=${r.filled_quantity} px=${r.avg_fill_price} last=${r.last_price} corrected=${r.corrected}`);
  const fix = await q<any>(`SELECT COUNT(*)::int AS n, COALESCE(SUM((data->>'profit_removed')::numeric),0) AS removed FROM system_events WHERE source='migration_077'`).catch(() => [{ n: "?", removed: 0 }]);
  const win = await q<any>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(realized_pnl),0) AS pnl FROM orders WHERE is_paper AND side='sell' AND status IN ('filled','partially_filled') AND updated_at > now() - interval '30 minutes'`);
  console.warn(`[big-loss] migration 077 re-priced ${fix[0].n} sells, removed $${Number(fix[0].removed).toFixed(2)}; last 30 min: ${win[0].n} paper sells, ${Number(win[0].pnl).toFixed(2)} realized`);
}
