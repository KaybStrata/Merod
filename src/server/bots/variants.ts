import "@/lib/server-only-shim";
import { randomUUID } from "node:crypto";
import { one, q } from "../db";

/**
 * A/B bot variants: "make 3 variants of Dip buyer" clones the bot with different take-profit / stop-loss / dip
 * settings at half the size. After 24 hours (or once each has 10 sells) Merod keeps the variant that made the most,
 * gives it the original size back, and pauses the rest — and tells you which won and why.
 */
const PRESETS = [
  { label: "B · quicker exits", f: { take_profit_pct: 0.6, stop_loss_pct: 0.8, dip_pct: 1 } },
  { label: "C · let it run", f: { take_profit_pct: 1.6, stop_loss_pct: 1.3, dip_pct: 1 } },
  { label: "D · deeper dips", f: { take_profit_pct: 1, stop_loss_pct: 1, dip_pct: 1.8 } },
  { label: "E · trailing stop", f: { take_profit_pct: 1, stop_loss_pct: 1, dip_pct: 1 }, extra: { trailing_stop_pct: 2 } },
];

export async function makeVariants(userId: string, botId: string, count = 3) {
  const b = await one<any>("SELECT * FROM trading_bots WHERE id=$1 AND user_id=$2", [botId, userId]);
  if (!b) throw new Error("Bot not found");
  if (b.strategy_id !== "dip_rebound_loop") throw new Error("Variants work on buy-low / sell-high loop bots for now.");
  const n = Math.max(1, Math.min(4, count - 1)); // the original counts as variant A
  const group = randomUUID();
  const p = b.params ?? {};
  const half = Math.max(1, Math.round(Number(p.amount_usd ?? 100) / 2 * 100) / 100);
  await q("INSERT INTO bot_variants (group_id, bot_id, user_id, label, base_amount) VALUES ($1,$2,$3,'A · original',$4) ON CONFLICT (bot_id) DO NOTHING", [group, botId, userId, Number(p.amount_usd ?? 100)]);
  await q("UPDATE trading_bots SET params = params || $2::jsonb WHERE id=$1", [botId, JSON.stringify({ amount_usd: half })]);
  const made: string[] = [];
  for (const v of PRESETS.slice(0, n)) {
    const np: any = { ...p, amount_usd: half, ...(v.extra ?? {}) };
    for (const [k, mult] of Object.entries(v.f)) if (p[k] != null && Number(p[k]) > 0) np[k] = Math.round(Number(p[k]) * mult * 100) / 100;
    if (!np.stop_loss_pct && v.f.stop_loss_pct !== 1) np.stop_loss_pct = v.f.stop_loss_pct < 1 ? 3 : 6;
    const row = await one<any>(
      `INSERT INTO trading_bots (user_id, name, description, strategy_id, params, asset_ids, markets, account_id, is_paper, status, budget_usd, max_position_usd, max_daily_spend_usd, max_daily_loss_usd,
         max_trades_per_day, min_liquidity_usd, max_slippage_bps, max_price_deviation_pct, schedule, approval_required, notify, created_from_prompt, allow_risky)
       SELECT user_id, $2, 'A/B variant of ' || name, strategy_id, $3, asset_ids, markets, account_id, is_paper, status, 0, max_position_usd, 0, 0,
         max_trades_per_day, min_liquidity_usd, max_slippage_bps, max_price_deviation_pct, schedule, approval_required, notify, created_from_prompt, allow_risky
         FROM trading_bots WHERE id=$1 RETURNING id`, [botId, `${b.name} · ${v.label}`.slice(0, 80), JSON.stringify(np)]);
    await q("INSERT INTO bot_variants (group_id, bot_id, user_id, label, base_amount) VALUES ($1,$2,$3,$4,$5)", [group, row.id, userId, v.label, Number(p.amount_usd ?? 100)]);
    made.push(`${v.label}: take-profit ${np.take_profit_pct ?? "—"}%, stop-loss ${np.stop_loss_pct ?? "—"}%, dip ${np.dip_pct ?? 0}%${np.trailing_stop_pct ? `, trailing ${np.trailing_stop_pct}%` : ""}`);
  }
  return { group, lines: [`A · original: unchanged settings`, ...made], half };
}

/** Prompt: "make 3 variants of Dip buyer", "a/b test Dip buyer", "test 4 versions of my SOL bot". */
export async function variantCommand(userId: string, text: string): Promise<string | null> {
  const t = text.toLowerCase();
  if (!/\b(variants?|versions?|a\/?b[ -]?test|split[ -]?test)\b/.test(t) || !/\b(make|create|test|try|run|start|a\/?b)\b/.test(t)) return null;
  const count = Number(t.match(/\b(\d)\s*(?:variants?|versions?)\b/)?.[1] ?? 3);
  const { parseTargets } = await import("../ai/bulk-edit");
  const rest = text.replace(/\b(make|create|test|try|run|start|a\/?b[ -]?test|split[ -]?test|\d|variants?|versions?|of|for|my|the)\b/gi, " ");
  const tg = (await parseTargets(userId, rest).catch(() => null))?.filter((x) => x.kind === "bot");
  if (!tg?.length) return "Which bot? Say e.g. “make 3 variants of Dip buyer”.";
  const r = await makeVariants(userId, tg[0].id, Math.max(2, Math.min(5, count)));
  return [`A/B test started for ${tg[0].name}: ${r.lines.length} versions, each trading $${r.half} (half size) so you're not betting more:`, ...r.lines.map((l) => `• ${l}`),
    "After 24 hours (or 10 sells each) Merod keeps the one that made the most, gives it the full size back, and pauses the others. You'll get a message with the result."].join("\n");
}

/** Worker: decide finished A/B tests. */
export async function decideVariants() {
  const groups = await q<any>(`SELECT group_id, user_id, MIN(created_at) AS started, MAX(base_amount) AS base FROM bot_variants WHERE decided_at IS NULL GROUP BY group_id, user_id`);
  let n = 0;
  for (const g of groups) {
    const rows = await q<any>(`SELECT v.bot_id, v.label, b.name, b.status, COALESCE((SELECT SUM(realized_pnl) FROM orders o WHERE o.source='bot' AND o.source_ref=v.bot_id::text AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at >= v.created_at),0) AS pnl,
                                       (SELECT COUNT(*)::int FROM orders o WHERE o.source='bot' AND o.source_ref=v.bot_id::text AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at >= v.created_at) AS sells
                                  FROM bot_variants v JOIN trading_bots b ON b.id=v.bot_id WHERE v.group_id=$1`, [g.group_id]);
    if (rows.length < 2) { await q("UPDATE bot_variants SET decided_at=now() WHERE group_id=$1", [g.group_id]); continue; }
    const old = Date.now() - new Date(g.started).getTime() > 86_400_000;
    if (!old && !rows.every((r) => r.sells >= 10)) continue;
    rows.sort((a, b) => Number(b.pnl) - Number(a.pnl));
    const win = rows[0];
    await q("UPDATE trading_bots SET params = params || $2::jsonb WHERE id=$1", [win.bot_id, JSON.stringify({ amount_usd: Number(g.base) })]);
    for (const r of rows.slice(1)) await q("UPDATE trading_bots SET status='paused' WHERE id=$1 AND status='running'", [r.bot_id]);
    await q("UPDATE bot_variants SET decided_at=now(), winner=(bot_id=$2) WHERE group_id=$1", [g.group_id, win.bot_id]);
    const { notify } = await import("../engine/engine");
    const lines = rows.map((r) => `${r.label}: ${Number(r.pnl) >= 0 ? "+" : "−"}$${Math.abs(Number(r.pnl)).toFixed(2)} from ${r.sells} sells`).join(" · ");
    await notify(g.user_id, "bot", `A/B test done: “${win.name}” won`, `${lines}. It's back to full size ($${Number(g.base)}); the others are paused.`, `/bots/${win.bot_id}`).catch(() => {});
    n++;
  }
  return n;
}
