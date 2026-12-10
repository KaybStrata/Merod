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
    // VACUUM FULL writes a full new copy of the table before dropping the old one: on a nearly full disk that can fill it
    // and crash the database. Only rewrite tables that fit comfortably in the space left (disk size: DB_DISK_LIMIT_GB, default 5).
    const limitBytes = Number(process.env.DB_DISK_LIMIT_GB ?? 5) * 1024 ** 3;
    const dbSize = Number((await c.query("SELECT pg_database_size(current_database()) AS b")).rows[0]?.b ?? 0);
    const headroom = limitBytes * 0.85 - dbSize;
    for (const r of rows) {
      const t = String(r.relname).replace(/"/g, "");
      const size = Number((await c.query("SELECT pg_total_relation_size($1::regclass) AS b", [`"${t}"`])).rows[0]?.b ?? 0);
      if (size * 2 > headroom) { console.warn(`[maintenance] skipped rewriting ${t} (${(size / 1048576).toFixed(0)} MB): not enough free disk (db ${(dbSize / 1073741824).toFixed(2)} GB of ${(limitBytes / 1073741824).toFixed(0)} GB)`); continue; }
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
  await auditPaper().catch((e) => console.warn(`[audit] failed: ${String(e?.message ?? e).slice(0, 200)}`));
}

/**
 * Double check of paper trading after the bad-price fixes: any fill still at an impossible price (1,000×+ away from
 * the coin's typical hourly price over the surrounding week), open positions bought at such prices, what the
 * corrections changed, and the owner's paper stats. Trading numbers only.
 */
export async function auditPaper() {
  const { q, one } = await import("./db");
  const bad = await q<any>(
    `WITH med AS (
       SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m FROM price_bars
        WHERE timeframe='1h' AND ts > now() - interval '15 days' GROUP BY asset_id HAVING COUNT(*) >= 12)
     SELECT o.side, o.source, a.symbol, o.avg_fill_price, med.m, o.realized_pnl, o.filled_quantity, o.updated_at
       FROM orders o JOIN assets a ON a.id=o.asset_id JOIN med ON med.asset_id=o.asset_id
      WHERE o.is_paper AND a.asset_class='crypto' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '14 days'
        AND med.m > 0 AND (o.avg_fill_price / med.m >= 1000 OR o.avg_fill_price / med.m <= 0.001)
        AND NOT (o.checks @> '[{"name":"price_corrected"}]')
      ORDER BY abs(o.realized_pnl) DESC LIMIT 15`);
  for (const r of bad) console.warn(`[audit] still-bad ${r.side} ${r.symbol} src=${r.source} px=${r.avg_fill_price} typical=${Number(r.m).toPrecision(6)} pnl=${Number(r.realized_pnl).toFixed(2)} at=${new Date(r.updated_at).toISOString()}`);
  const pos = await q<any>(
    `SELECT a.symbol, p.quantity, p.avg_cost, a.last_price FROM positions p JOIN trading_accounts t ON t.id=p.account_id JOIN assets a ON a.id=p.asset_id
      WHERE t.kind='paper' AND p.quantity > 0 AND a.last_price > 0 AND p.avg_cost / a.last_price >= 1000 ORDER BY p.quantity * p.avg_cost DESC LIMIT 10`);
  for (const r of pos) console.warn(`[audit] held-at-bad-cost ${r.symbol} qty=${r.quantity} avgCost=${r.avg_cost} now=${r.last_price} costUsd=${(Number(r.quantity) * Number(r.avg_cost)).toFixed(2)}`);
  const ev = await q<any>(`SELECT source, message, COUNT(*)::int AS n, COALESCE(SUM((data->>'profit_removed')::numeric),0) AS removed, COALESCE(SUM((data->>'overpaid_returned')::numeric),0) AS refunded
                             FROM system_events WHERE source IN ('migration_077','migration_078') GROUP BY source, message`);
  for (const e of ev) console.warn(`[audit] ${e.source}: ${e.message} ×${e.n}${Number(e.removed) ? ` removed $${Number(e.removed).toFixed(2)}` : ""}${Number(e.refunded) ? ` refunded $${Number(e.refunded).toFixed(2)}` : ""}`);
  const corrected = await one<any>(`SELECT COUNT(*) FILTER (WHERE checks @> '[{"name":"price_corrected"}]' AND side='sell')::int AS sells, COUNT(*) FILTER (WHERE checks @> '[{"name":"price_corrected"}]' AND side='buy')::int AS buys,
                                          COUNT(*) FILTER (WHERE checks @> '[{"name":"price_correction_reverted"}]')::int AS reverted FROM orders WHERE is_paper`);
  console.warn(`[audit] corrected now: ${corrected?.sells} sells, ${corrected?.buys} buys; restored as real: ${corrected?.reverted}; still-bad fills: ${bad.length}; positions held at a bad cost: ${pos.length}`);
  // The owner's paper stats.
  const owners = await q<any>("SELECT id FROM users WHERE role='super_admin'");
  for (const u of owners) {
    const cash = Number((await one<any>("SELECT COALESCE(SUM(cash_balance),0) AS c FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u.id]))?.c ?? 0);
    const held = Number((await one<any>(`SELECT COALESCE(SUM(p.quantity * COALESCE(a.last_price,0)),0) AS v FROM positions p JOIN trading_accounts t ON t.id=p.account_id JOIN assets a ON a.id=p.asset_id WHERE t.user_id=$1 AND t.kind='paper' AND p.quantity > 0`, [u.id]))?.v ?? 0);
    const ew = Number((await one<any>("SELECT COALESCE(SUM(balance),0) AS b FROM e_wallets WHERE user_id=$1", [u.id]).catch(() => ({ b: 0 })))?.b ?? 0);
    const { investedPaper } = await import("./review/invested");
    const put = await investedPaper(u.id);
    const w = await one<any>(
      `SELECT ${["30 minutes", "24 hours", "7 days", "100 years"].map((iv, i) => `
          COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at > now() - interval '${iv}'),0) AS n${i},
          COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at > now() - interval '${iv}' AND realized_pnl > 0),0) AS w${i},
          COALESCE(SUM(realized_pnl) FILTER (WHERE updated_at > now() - interval '${iv}' AND realized_pnl < 0),0) AS l${i},
          COUNT(*) FILTER (WHERE updated_at > now() - interval '${iv}')::int AS c${i}`).join(",")}
         FROM orders WHERE user_id=$1 AND is_paper AND side='sell' AND status IN ('filled','partially_filled')`, [u.id]);
    console.warn(`[audit] owner paper: cash=$${cash.toFixed(2)} held=$${held.toFixed(2)} total=$${(cash + held).toFixed(2)} e-wallets=$${ew.toFixed(2)} put-in=$${put.toFixed(2)}`);
    // Which account the owner signs in with (no passwords — those are only stored as hashes).
    try {
      const acc = await one<any>(`SELECT u.email, u.created_at,
          (SELECT max(created_at) FROM audit_logs a WHERE a.user_id=u.id AND a.action='auth.login') AS last_login,
          (SELECT max(created_at) FROM orders o WHERE o.user_id=u.id) AS last_order, u.totp_enabled,
          (SELECT max(created_at) FROM password_resets r WHERE r.user_id=u.id) AS last_reset
        FROM users u WHERE u.id=$1`, [u.id]);
      if (acc) console.warn(`[audit] owner account: email=${acc.email} · created ${new Date(acc.created_at).toISOString().slice(0, 10)} · last sign-in ${acc.last_login ? new Date(acc.last_login).toISOString() : "unknown"} · last trade ${acc.last_order ? new Date(acc.last_order).toISOString() : "none"} · 2FA ${acc.totp_enabled ? "on" : "off"} · last reset link asked for ${acc.last_reset ? new Date(acc.last_reset).toISOString() : "never"}`);
    } catch (e: any) { console.warn(`[audit] owner account check failed: ${String(e?.message ?? e).slice(0, 160)}`); }
    // Why buys were skipped in the last 24h: AllSee's own "not bought" reasons, and refused buy orders by source.
    try {
      const sk = await q<any>(`SELECT left(regexp_replace(COALESCE(close_reason,''), '[0-9.$]+', '#', 'g'), 90) AS why, count(*)::int AS n FROM allsee_trades
          WHERE user_id=$1 AND status='failed' AND COALESCE(closed_at, opened_at) > now() - interval '24 hours' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [u.id]);
      console.warn(`[audit] owner skipped AllSee buys 24h: ${sk.map((r) => `${r.n}× ${r.why}`).join(" | ") || "none"}`);
      const rj = await q<any>(`SELECT source, status, left(regexp_replace(COALESCE(status_reason,''), '[0-9.$]+', '#', 'g'), 90) AS why, count(*)::int AS n FROM orders
          WHERE user_id=$1 AND side='buy' AND status IN ('rejected','cancelled','failed','pending_approval','expired') AND created_at > now() - interval '24 hours' GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 12`, [u.id]);
      console.warn(`[audit] owner refused buys 24h: ${rj.map((r) => `${r.n}× ${r.source}/${r.status}: ${r.why}`).join(" | ") || "none"}`);
      const pa = await q<any>(`SELECT a.symbol, a.asset_class, a.last_price, count(*)::int AS n, count(*) FILTER (WHERE o.created_at > now() - interval '1 hour')::int AS n1, max(o.status_reason) AS eg FROM orders o JOIN assets a ON a.id=o.asset_id
          WHERE o.user_id=$1 AND o.side='buy' AND o.status='rejected' AND o.created_at > now() - interval '24 hours' AND (o.status_reason LIKE 'Price jumped%' OR o.status_reason LIKE 'Price looks wrong%')
          GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 8`, [u.id]).catch(() => []);
      console.warn(`[audit] owner price refusals by asset 24h: ${pa.map((r) => `${r.symbol}[${r.asset_class}] ${r.n}× (last 1h ${r.n1}) px=${Number(r.last_price).toPrecision(6)} e.g. "${String(r.eg).slice(0, 110)}"`).join(" | ") || "none"}`);
      // Which kind of account those refusals came from, with one full example each.
      const byAcct = await q<any>(`SELECT o.source, t.kind, t.provider_id, o.is_paper, count(*)::int AS n, max(o.status_reason) AS sample, max(t.cash_balance) AS cash
          FROM orders o JOIN trading_accounts t ON t.id=o.account_id
          WHERE o.user_id=$1 AND o.side='buy' AND o.status IN ('rejected','failed') AND o.created_at > now() - interval '24 hours' GROUP BY 1,2,3,4 ORDER BY 5 DESC LIMIT 8`, [u.id]);
      console.warn(`[audit] owner refused buys by account 24h: ${byAcct.map((r) => `${r.n}× ${r.source} on ${r.kind}/${r.provider_id}${r.is_paper ? " (paper)" : " (REAL)"} cash ${Number(r.cash).toFixed(2)} e.g. "${String(r.sample ?? "").slice(0, 110)}"`).join(" | ") || "none"}`);
      const res = await q<any>(`SELECT o.status, count(*)::int AS n, COALESCE(SUM(r.amount),0) AS amt FROM cash_reservations r JOIN orders o ON o.id=r.order_id JOIN trading_accounts t ON t.id=r.account_id
          WHERE t.user_id=$1 AND t.kind='paper' AND o.status IN ('validated','submitted','partially_filled','pending_approval','unknown') GROUP BY 1`, [u.id]);
      console.warn(`[audit] owner paper cash held by open orders: ${res.map((r) => `${r.status} ${r.n} orders $${Number(r.amt).toFixed(2)}`).join(" · ") || "none"}`);
    } catch (e: any) { console.warn(`[audit] owner skip check failed: ${String(e?.message ?? e).slice(0, 160)}`); }
    // Biggest holdings by value (to spot a broken price or quantity at a glance).
    try {
      const top = await q<any>(`SELECT a.symbol, a.id, a.price_source, p.quantity, p.avg_cost, a.last_price, p.quantity*a.last_price AS value,
          (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) FROM price_bars b WHERE b.asset_id=a.id AND b.ts > now() - interval '3 days') AS med
        FROM positions p JOIN assets a ON a.id=p.asset_id JOIN trading_accounts t ON t.id=p.account_id
        WHERE p.user_id=$1 AND t.kind='paper' AND p.quantity > 0 ORDER BY p.quantity*a.last_price DESC NULLS LAST LIMIT 5`, [u.id]);
      console.warn(`[audit] owner top holdings: ${top.map((r) => `${r.symbol} qty=${Number(r.quantity)} px=${Number(r.last_price)} (${r.price_source}) cost=${Number(r.avg_cost)} med3d=${r.med == null ? "-" : Number(r.med)} value=$${Number(r.value).toFixed(2)} id=${String(r.id).slice(0, 8)}`).join(" | ")}`);
    } catch (e: any) { console.warn(`[audit] owner top holdings failed: ${String(e?.message ?? e).slice(0, 160)}`); }
    // Profit you can take as cash, per source, and the profit rules that already move it.
    try {
      const { takeableProfit } = await import("./ewallets");
      const tp = await takeableProfit(u.id);
      console.warn(`[audit] owner takeable: can take now $${tp.canTakeNow.toFixed(2)} (free cash $${tp.freeCash.toFixed(2)}) · ${tp.sources.map((x) => `${x.source} made ${x.realized.toFixed(2)} taken ${x.taken.toFixed(2)} left ${x.canTake.toFixed(2)}`).join(" · ")}`);
      const rules = await q<any>("SELECT r.scope, r.scope_ref, r.percent, r.active, w.name FROM e_wallet_rules r JOIN e_wallets w ON w.id=r.wallet_id WHERE r.user_id=$1", [u.id]);
      console.warn(`[audit] owner e-wallet rules: ${rules.map((r) => `${r.percent}% of ${r.scope === "all" ? "all" : r.scope_ref} → ${r.name}${r.active ? "" : " (off)"}`).join(" · ") || "none"}`);
    } catch (e: any) { console.warn(`[audit] owner takeable check failed: ${String(e?.message ?? e).slice(0, 160)}`); }
    // Profit split: coins/crypto vs stocks (ETFs count as stocks).
    const cls = await q<any>(
      `SELECT CASE WHEN a.asset_class='crypto' THEN 'crypto' ELSE 'stocks' END AS k, ${["1 hour", "24 hours", "7 days", "100 years"].map((iv, i) => `
          COALESCE(SUM(o.realized_pnl) FILTER (WHERE o.updated_at > now() - interval '${iv}' AND o.realized_pnl > 0),0) AS w${i},
          COALESCE(SUM(o.realized_pnl) FILTER (WHERE o.updated_at > now() - interval '${iv}' AND o.realized_pnl < 0),0) AS l${i},
          COUNT(*) FILTER (WHERE o.updated_at > now() - interval '${iv}')::int AS c${i}`).join(",")}
         FROM orders o JOIN assets a ON a.id=o.asset_id WHERE o.user_id=$1 AND o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') GROUP BY 1`, [u.id]).catch(() => []);
    for (const c of cls) console.warn(`[audit] owner profit by class ${c.k}: ${["1h", "24h", "7d", "all"].map((l, i) => `${l} net ${(Number(c[`w${i}`]) + Number(c[`l${i}`])).toFixed(2)} (won ${Number(c[`w${i}`]).toFixed(2)} lost ${Number(c[`l${i}`]).toFixed(2)} ×${c[`c${i}`]})`).join(" · ")}`);
    // The biggest sales of the last 6 hours, with the price they sold at vs what they cost and the coin's 24h typical price.
    const big = await q<any>(
      `SELECT a.symbol, a.asset_class, o.source, o.filled_quantity AS qty, o.avg_fill_price AS px, o.realized_pnl AS pnl, o.updated_at, o.checks,
              (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY close) FROM price_bars b WHERE b.asset_id=o.asset_id AND b.timeframe='5m' AND b.ts > o.updated_at - interval '24 hours' AND b.ts < o.updated_at - interval '10 minutes') AS med,
              (SELECT COUNT(*) FROM price_bars b WHERE b.asset_id=o.asset_id AND b.timeframe='5m' AND b.ts > o.updated_at - interval '24 hours')::int AS bars
         FROM orders o JOIN assets a ON a.id=o.asset_id
        WHERE o.user_id=$1 AND o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '6 hours'
        ORDER BY abs(o.realized_pnl) DESC NULLS LAST LIMIT 12`, [u.id]).catch((e) => { console.warn(`[audit] big sales failed: ${e.message}`); return []; });
    // Biggest losing sales of the last 3 days, with the buys behind them (finds bad-price buys).
    const losses = await q<any>(
      `SELECT o.id, a.symbol, o.source, o.filled_quantity AS qty, o.avg_fill_price AS px, o.realized_pnl AS pnl, o.created_at, o.updated_at,
              (SELECT string_agg(e->>'name', ',') FROM jsonb_array_elements(o.checks) e WHERE e->>'name' LIKE '%correct%') AS fixes,
              (SELECT count(*)::int FROM orders b WHERE b.account_id=o.account_id AND b.asset_id=o.asset_id AND b.side='buy' AND b.is_paper AND b.status IN ('filled','partially_filled') AND b.created_at < o.created_at AND b.created_at > o.created_at - interval '7 days') AS nbuys,
              (SELECT max(b.avg_fill_price) FROM orders b WHERE b.account_id=o.account_id AND b.asset_id=o.asset_id AND b.side='buy' AND b.is_paper AND b.status IN ('filled','partially_filled') AND b.created_at < o.created_at AND b.created_at > o.created_at - interval '7 days') AS maxbuy,
              (SELECT min(b.created_at) FROM orders b WHERE b.account_id=o.account_id AND b.asset_id=o.asset_id AND b.side='buy' AND b.is_paper AND b.status IN ('filled','partially_filled') AND b.avg_fill_price > o.avg_fill_price * 20 AND b.created_at < o.created_at) AS firstbad,
              (SELECT p.avg_cost FROM positions p WHERE p.account_id=o.account_id AND p.asset_id=o.asset_id) AS poscost
         FROM orders o JOIN assets a ON a.id=o.asset_id
        WHERE o.user_id=$1 AND o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '3 days' AND o.realized_pnl < -1000
        ORDER BY o.realized_pnl LIMIT 6`, [u.id]).catch((e) => { console.warn(`[audit] losses failed: ${e.message}`); return []; });
    for (const l of losses) console.warn(`[audit] big loss ${l.symbol} src=${l.source} pnl=${Number(l.pnl).toFixed(2)} qty=${Number(l.qty).toPrecision(6)} sold@${Number(l.px).toPrecision(6)} created=${new Date(l.created_at).toISOString()} fixes=${l.fixes ?? "-"} buys7d=${l.nbuys} maxbuy=${l.maxbuy != null ? Number(l.maxbuy).toPrecision(6) : "-"} firstbadbuy=${l.firstbad ? new Date(l.firstbad).toISOString() : "-"} poscost=${l.poscost != null ? Number(l.poscost).toPrecision(6) : "-"}`);
    for (const b of big) {
      const qty = Number(b.qty), px = Number(b.px), pnl = Number(b.pnl ?? 0), cost = qty > 0 ? px - pnl / qty : 0;
      console.warn(`[audit] big sale ${new Date(b.updated_at).toISOString()} ${b.symbol} [${b.asset_class}] src=${b.source} pnl=${pnl.toFixed(2)} sold@${px.toPrecision(6)} cost@${cost.toPrecision(6)} (${cost > 0 ? (((px - cost) / cost) * 100).toFixed(1) : "?"}%) proceeds=${(qty * px).toFixed(2)} typical24h=${b.med != null ? Number(b.med).toPrecision(6) : "-"} (${b.bars} bars) ratio=${b.med ? (px / Number(b.med)).toFixed(2) : "-"} checks=${(b.checks ?? []).filter((c: any) => c.ok === false || /price/.test(c.name)).map((c: any) => `${c.name}:${c.ok}`).join(",")}`);
    }
    // Disk: the biggest tables (the database disk filled up once).
    const sizes = await q<any>(`SELECT relname, pg_total_relation_size(relid) AS b, n_live_tup FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 12`).catch(() => []);
    const dbsz = await one<any>("SELECT pg_database_size(current_database()) AS b").catch(() => null);
    console.warn(`[audit] disk: database ${(Number(dbsz?.b ?? 0) / 1073741824).toFixed(2)} GB · ${sizes.map((t) => `${t.relname} ${(Number(t.b) / 1048576).toFixed(0)}MB/${t.n_live_tup}`).join(", ")}`);
    const m86 = await one<any>(`SELECT COUNT(*) FILTER (WHERE message='Phantom oversell removed')::int AS n, COALESCE(SUM((data->>'cash_change')::numeric),0) AS cash,
                                       COALESCE(SUM((data->>'fee_refunded')::numeric),0) AS fees FROM system_events WHERE source='migration_086'`).catch(() => null);
    const m87 = await q<any>(`SELECT a.symbol, (e.data->>'cash_change')::numeric AS cash, (e.data->>'realized_now')::numeric AS real FROM system_events e LEFT JOIN assets a ON a.id::text = e.data->>'asset' WHERE e.source='migration_087' AND e.message='Stock split jump re-priced'`).catch(() => []);
    if (m87.length) console.warn(`[audit] migration_087 stock jumps re-priced: ${m87.map((r) => `${r.symbol} cash ${Number(r.cash).toFixed(2)}`).join(", ")}`);
    if (m86) console.warn(`[audit] migration_086 phantom oversells undone: ${m86.n} sales, cash ${Number(m86.cash).toFixed(2)}, fees refunded ${Number(m86.fees).toFixed(2)}`);
    // A sale that gained 200%+ : show the buys behind it and the coin's real price range, to tell a real pump from a bad buy tick.
    for (const sym of [...new Set(big.filter((b) => { const qty = Number(b.qty), px = Number(b.px), c = qty > 0 ? px - Number(b.pnl ?? 0) / qty : 0; return c > 0 && px / c >= 3; }).map((b) => b.symbol))].slice(0, 3)) {
      const buys = await q<any>(
        `SELECT o.id, o.source, o.source_ref, o.filled_quantity, o.avg_fill_price, o.realized_pnl, o.updated_at, o.side, o.checks
           FROM orders o JOIN assets a ON a.id=o.asset_id WHERE o.user_id=$1 AND o.is_paper AND a.symbol=$2 AND o.status IN ('filled','partially_filled')
          ORDER BY o.updated_at DESC LIMIT 25`, [u.id, sym]).catch(() => []);
      for (const b of buys) console.warn(`[audit] pump-check ${sym} ${b.side} ${new Date(b.updated_at).toISOString()} src=${b.source}:${String(b.source_ref ?? "").slice(0, 8)} qty=${Number(b.filled_quantity).toPrecision(6)} px=${Number(b.avg_fill_price).toPrecision(6)} pnl=${Number(b.realized_pnl ?? 0).toFixed(2)}`);
      const rng = await q<any>(
        `SELECT date_trunc('day', ts) AS d, MIN(low) AS lo, MAX(high) AS hi, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS med, COUNT(*)::int AS n
           FROM price_bars b JOIN assets a ON a.id=b.asset_id WHERE a.symbol=$1 AND b.timeframe='1h' AND b.ts > now() - interval '15 days' GROUP BY 1 ORDER BY 1`, [sym]).catch(() => []);
      console.warn(`[audit] pump-check ${sym} daily 1h: ${rng.map((r) => `${new Date(r.d).toISOString().slice(5, 10)} ${Number(r.lo).toPrecision(3)}-${Number(r.hi).toPrecision(3)} med ${Number(r.med).toPrecision(3)} (${r.n})`).join(" | ")}`);
      const pos = await q<any>(`SELECT p.quantity, p.avg_cost, p.realized_pnl FROM positions p JOIN trading_accounts t ON t.id=p.account_id JOIN assets a ON a.id=p.asset_id WHERE t.user_id=$1 AND t.kind='paper' AND a.symbol=$2`, [u.id, sym]).catch(() => []);
      for (const p of pos) console.warn(`[audit] pump-check ${sym} position qty=${Number(p.quantity).toPrecision(6)} avg_cost=${Number(p.avg_cost).toPrecision(6)} realized=${Number(p.realized_pnl).toFixed(2)}`);
    }
    ["30m", "24h", "7d", "all"].forEach((label, i) => console.warn(`[audit] owner profit ${label}: net ${Number(w[`n${i}`]).toFixed(2)} = won ${Number(w[`w${i}`]).toFixed(2)} + lost ${Number(w[`l${i}`]).toFixed(2)} over ${w[`c${i}`]} sales`));
    // Can the chatbot use Claude / ChatGPT for open questions? (yes/no only; keys are never read out)
    try {
      const { aiAvailable } = await import("./ai/llm");
      const ai = { claude: await aiAvailable("anthropic", u.id).catch(() => false), chatgpt: await aiAvailable("openai", u.id).catch(() => false) };
      const fb = await one<any>(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE (data->>'fallback')::boolean)::int AS fb FROM audit_logs WHERE user_id=$1 AND action='ai.prompt' AND created_at > now() - interval '24 hours'`, [u.id]);
      console.warn(`[audit] owner AI: claude=${ai.claude} chatgpt=${ai.chatgpt}; prompts 24h=${fb?.n ?? 0}, answered without the outside AI=${fb?.fb ?? 0}`);
    } catch (e: any) { console.warn(`[audit] owner AI check failed: ${String(e?.message ?? e).slice(0, 120)}`); }
    // Losing sales since "only sell in profit" was enforced for every seller (deployed 2026-12-04 17:51 UTC), by source.
    const risk = await one<any>("SELECT sell_only_in_profit AS on, min_profit_pct AS min FROM risk_settings WHERE user_id=$1", [u.id]);
    const lossy = await q<any>(
      `SELECT o.source, COUNT(*)::int AS n, SUM(o.realized_pnl) AS pnl, string_agg(DISTINCT a.symbol, ',') AS coins, MAX(o.updated_at) AS last,
              COUNT(*) FILTER (WHERE (SELECT avg_cost FROM positions p WHERE p.account_id=o.account_id AND p.asset_id=o.asset_id) IS NULL)::int AS no_cost
         FROM orders o JOIN assets a ON a.id=o.asset_id
        WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.realized_pnl < 0 AND o.created_at > '2026-12-04 17:52:00+00'
        GROUP BY o.source`, [u.id]);
    console.warn(`[audit] profit-only switch: ${risk?.on ? `ON (min +${risk.min}%)` : "OFF"}; losing sales since it covered every seller: ${lossy.length ? lossy.map((r) => `${r.source} ×${r.n} (${Number(r.pnl).toFixed(2)}; ${String(r.coins).slice(0, 60)}; last ${new Date(r.last).toISOString()})`).join(" | ") : "none"}`);
    // How Merod reads each active skill / point / rule (to catch wording it doesn't recognise).
    const { extractRules } = await import("./skills");
    const sks = await q<any>("SELECT kind, name, instructions, scope FROM skills WHERE user_id=$1 AND active AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at", [u.id]);
    for (const s of sks) console.warn(`[audit] ${s.kind} “${s.name}”${s.kind === "rule" ? ` [${s.scope}]` : ""}: "${String(s.instructions).replace(/\s+/g, " ").slice(0, 160)}" → ${JSON.stringify(extractRules(String(s.instructions)))}`);
    // What migration 081 restored, per coin: how far the restored price is from the coin's 15-day typical price.
    const restored = await q<any>(
      `WITH med AS (SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m FROM price_bars WHERE timeframe='1h' AND ts > now() - interval '15 days' GROUP BY asset_id)
       SELECT a.symbol, o.side, COUNT(*)::int AS n, SUM(o.realized_pnl) AS pnl,
              SUM(o.filled_quantity * (o.avg_fill_price - (e->>'fair_price')::numeric)) AS dollars,
              MIN(o.avg_fill_price / NULLIF(med.m, 0)) AS rmin, MAX(o.avg_fill_price / NULLIF(med.m, 0)) AS rmax, MAX(med.m) AS typical
         FROM orders o JOIN assets a ON a.id=o.asset_id LEFT JOIN med ON med.asset_id=o.asset_id
         CROSS JOIN LATERAL (SELECT e FROM jsonb_array_elements(o.checks) e WHERE e->>'name'='price_correction_reverted' AND e->>'reason'='real price before a crash' LIMIT 1) x
        WHERE o.user_id=$1 AND o.is_paper GROUP BY a.symbol, o.side ORDER BY abs(SUM(o.filled_quantity * (o.avg_fill_price - (e->>'fair_price')::numeric))) DESC LIMIT 25`, [u.id]).catch((e) => { console.warn(`[audit] 081 list failed: ${e.message}`); return []; });
    for (const r of restored) console.warn(`[audit] 081 restored ${r.symbol} ${r.side} ×${r.n}: dollars ${Number(r.dollars).toFixed(2)}, pnl now ${Number(r.pnl).toFixed(2)}, price/typical ${Number(r.rmin).toPrecision(3)}..${Number(r.rmax).toPrecision(3)} (typical ${Number(r.typical).toPrecision(4)})`);
    // Cash check per paper account (to find which one is off).
    const per = await q<any>(
      `WITH acct AS (SELECT id, cash_balance, COALESCE((metadata->>'starting_balance')::numeric, 100000) AS start FROM trading_accounts WHERE user_id=$1 AND kind='paper'),
            lr AS (SELECT DISTINCT ON (account_id) account_id, amount_usd, created_at FROM transactions WHERE user_id=$1 AND kind='reset' ORDER BY account_id, created_at DESC)
       SELECT a.id, a.cash_balance, COALESCE(lr.amount_usd, a.start)
              + COALESCE((SELECT SUM(t.amount_usd) FROM transactions t WHERE t.account_id=a.id AND t.status='confirmed' AND t.kind IN ('deposit','withdrawal','transfer','fee') AND (lr.created_at IS NULL OR t.created_at > lr.created_at)),0)
              + COALESCE((SELECT SUM(CASE WHEN o.side='sell' THEN x.quantity*x.price ELSE -x.quantity*x.price END - x.fee_usd) FROM executions x JOIN orders o ON o.id=x.order_id WHERE o.account_id=a.id AND (lr.created_at IS NULL OR x.executed_at > lr.created_at)),0) AS rebuilt,
              (SELECT COALESCE(SUM(platform_fee_usd),0) FROM orders WHERE account_id=a.id) AS pfees,
              (SELECT COALESCE(SUM(amount_usd),0) FROM transactions WHERE account_id=a.id AND kind='fee') AS fee_tx
         FROM acct a LEFT JOIN lr ON lr.account_id=a.id`, [u.id]);
    for (const r of per) console.warn(`[audit] cash per account ${String(r.id).slice(0, 8)}: stored ${Number(r.cash_balance).toFixed(2)} rebuilt ${Number(r.rebuilt).toFixed(2)} diff ${(Number(r.cash_balance) - Number(r.rebuilt)).toFixed(2)} · platform fees on orders ${Number(r.pfees).toFixed(2)} vs fee records ${Number(r.fee_tx).toFixed(2)}`);
    // Where the week's losses came from: the 8 worst hours, with coins, sources and whether a price correction touched them.
    const hours = await q<any>(
      `SELECT date_trunc('hour', o.updated_at) AS h, COUNT(*)::int AS n, SUM(o.realized_pnl) AS pnl,
              string_agg(DISTINCT a.symbol, ',') AS coins, string_agg(DISTINCT o.source, ',') AS src,
              COUNT(*) FILTER (WHERE o.checks @> '[{"name":"price_corrected"}]')::int AS corrected,
              COUNT(*) FILTER (WHERE o.checks @> '[{"name":"price_correction_reverted"}]')::int AS reverted
         FROM orders o JOIN assets a ON a.id=o.asset_id
        WHERE o.user_id=$1 AND o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '7 days'
        GROUP BY 1 ORDER BY SUM(o.realized_pnl) LIMIT 8`, [u.id]);
    for (const h of hours) console.warn(`[audit] worst hour ${new Date(h.h).toISOString()}: ${h.n} sales, ${Number(h.pnl).toFixed(2)} (corrected ${h.corrected}, reverted ${h.reverted}) src=${h.src} coins=${String(h.coins).slice(0, 160)}`);
    const worst = await q<any>(
      `SELECT o.updated_at, a.symbol, o.source, o.realized_pnl, o.avg_fill_price, o.filled_quantity, (o.checks @> '[{"name":"price_corrected"}]') AS corr,
              (SELECT e->>'original_price' FROM jsonb_array_elements(o.checks) e WHERE e->>'name' IN ('price_corrected','price_correction_reverted') LIMIT 1) AS orig
         FROM orders o JOIN assets a ON a.id=o.asset_id
        WHERE o.user_id=$1 AND o.is_paper AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '7 days'
        ORDER BY o.realized_pnl LIMIT 12`, [u.id]);
    for (const r of worst) console.warn(`[audit] worst sale ${new Date(r.updated_at).toISOString()} ${r.symbol} src=${r.source} pnl=${Number(r.realized_pnl).toFixed(2)} px=${r.avg_fill_price} qty=${r.filled_quantity} corrected=${r.corr} origPx=${r.orig ?? "-"}`);
    // Reconciliation 1 (cash ledger): rebuild paper cash from scratch — starting balance (or last reset) + money added /
    // taken out / moved to e-wallets + every fill's cash (sells in, buys out, fees) — and compare with the stored cash.
    const led = await one<any>(
      `WITH acct AS (SELECT id, COALESCE((metadata->>'starting_balance')::numeric, 100000) AS start FROM trading_accounts WHERE user_id=$1 AND kind='paper'),
            lr AS (SELECT DISTINCT ON (account_id) account_id, amount_usd, created_at FROM transactions WHERE user_id=$1 AND kind='reset' ORDER BY account_id, created_at DESC),
            base AS (SELECT a.id, COALESCE(lr.amount_usd, a.start) AS start, lr.created_at AS since FROM acct a LEFT JOIN lr ON lr.account_id=a.id)
       SELECT (SELECT SUM(start) FROM base) AS start,
              (SELECT COALESCE(SUM(t.amount_usd),0) FROM transactions t JOIN base b ON b.id=t.account_id
                WHERE t.status='confirmed' AND t.kind IN ('deposit','withdrawal','transfer') AND (b.since IS NULL OR t.created_at > b.since)) AS flows,
              (SELECT COALESCE(SUM(t.amount_usd),0) FROM transactions t JOIN base b ON b.id=t.account_id
                WHERE t.status='confirmed' AND t.kind='fee' AND (b.since IS NULL OR t.created_at > b.since)) AS fees_tx,
              (SELECT COALESCE(SUM(CASE WHEN o.side='sell' THEN x.quantity*x.price ELSE -x.quantity*x.price END - x.fee_usd),0)
                 FROM executions x JOIN orders o ON o.id=x.order_id JOIN base b ON b.id=o.account_id WHERE b.since IS NULL OR x.executed_at > b.since) AS fills`, [u.id]);
    const ledger = Number(led.start) + Number(led.flows) + Number(led.fees_tx) + Number(led.fills);
    console.warn(`[audit] owner cash check: rebuilt from history $${ledger.toFixed(2)} (start ${Number(led.start).toFixed(2)} + added/moved ${Number(led.flows).toFixed(2)} + trades ${Number(led.fills).toFixed(2)} + fee records ${Number(led.fees_tx).toFixed(2)}) vs stored $${cash.toFixed(2)} → difference $${(cash - ledger).toFixed(2)}`);
    // Reconciliation 2 (average cost): money put in + profit from every sale − what's still paid into open coins = cash.
    const realizedAll = Number((await one<any>("SELECT COALESCE(SUM(realized_pnl),0) AS r FROM orders WHERE user_id=$1 AND is_paper AND side='sell' AND status IN ('filled','partially_filled')", [u.id]))?.r ?? 0);
    const openCost = Number((await one<any>(`SELECT COALESCE(SUM(p.quantity*p.avg_cost),0) AS c FROM positions p JOIN trading_accounts t ON t.id=p.account_id WHERE t.user_id=$1 AND t.kind='paper' AND p.quantity > 0`, [u.id]))?.c ?? 0);
    console.warn(`[audit] owner profit check: put in $${put.toFixed(2)} + sold profit $${realizedAll.toFixed(2)} − open coins' cost $${openCost.toFixed(2)} = $${(put + realizedAll - openCost).toFixed(2)} vs cash $${cash.toFixed(2)} → difference $${(cash - (put + realizedAll - openCost)).toFixed(2)}; open coins now worth $${held.toFixed(2)} (unrealized ${(held - openCost).toFixed(2)})`);
  }
}
