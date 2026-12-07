import "@/lib/server-only-shim";
import { one, q } from "./db";
import { HttpError } from "./errors";

/**
 * Talk "Update" / "Record": read recent trading (every filled order, grouped by the bot, agent or source that placed it,
 * and by coin), work out what's working and what isn't, and propose concrete changes:
 *   - turn off a bot/agent that keeps losing,
 *   - tighten a stop-loss when losses run much bigger than wins,
 *   - give a consistent winner a bigger trade size,
 *   - avoid a coin that keeps losing (a 7-day point that every bot and agent obeys).
 * Proposals are applied only when the user presses Apply, or automatically in Record mode when the user turned on
 * "auto-apply safe changes" (only risk-reducing changes are ever auto-applied: pausing, tighter stops, avoiding a coin).
 */
export type Action =
  | { type: "pause"; kind: "bot" | "agent"; id: string; name: string }
  | { type: "resume"; kind: "bot" | "agent"; id: string; name: string }
  | { type: "edit"; kind: "bot" | "agent"; id: string; name: string; edit: { stopLossPct?: number; takeProfitPct?: number; amountUsd?: number } }
  | { type: "point"; name: string; text: string };
export type Decision = { title: string; why: string; safe: boolean; action: Action };
type ActorStats = { key: string; kind: string; id: string | null; name: string; buys: number; sells: number; closed: number; wins: number; losses: number; net: number; volume: number; winPct: number[]; lossPct: number[]; coins: Record<string, number> };

const r2 = (n: number) => Math.round(n * 100) / 100;
const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const SOURCE_NAME: Record<string, string> = { manual: "Your manual trades", prompt: "Trades from prompts", shortcut: "Shortcuts", copy: "Mimic / copy trades", auto: "Auto trading", conditional: "Conditional orders", system: "System", signal: "Signal bots", allsee: "AllSee" };

export async function analyze(userId: string, hours = 24) {
  const h = Math.min(24 * 90, Math.max(1, hours));
  const rows = await q<any>(
    `SELECT o.source, o.source_ref, o.side, o.realized_pnl, o.filled_quantity, o.avg_fill_price, o.notional_usd, o.is_paper, a.symbol
       FROM orders o JOIN assets a ON a.id=o.asset_id
      WHERE o.user_id=$1 AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - make_interval(hours => $2::int)`, [userId, Math.ceil(h)]);
  const botIds = [...new Set(rows.filter((r) => r.source === "bot" && r.source_ref).map((r) => r.source_ref))];
  const agentIds = [...new Set(rows.filter((r) => r.source === "agent" && r.source_ref).map((r) => r.source_ref))];
  const bots = new Map((botIds.length ? await q<any>("SELECT id, name, status, strategy_id, params FROM trading_bots WHERE user_id=$1 AND id::text = ANY($2)", [userId, botIds]) : []).map((b) => [b.id, b]));
  const agents = new Map((agentIds.length ? await q<any>("SELECT id, name, status, strategy FROM agents WHERE user_id=$1 AND id::text = ANY($2)", [userId, agentIds]) : []).map((a) => [a.id, a]));

  const actors = new Map<string, ActorStats>();
  const coins = new Map<string, { symbol: string; net: number; closed: number; losses: number; wins: number }>();
  let net = 0, volume = 0, closed = 0, wins = 0;
  for (const r of rows) {
    const kind = (r.source === "bot" || r.source === "agent") && r.source_ref ? r.source : "source";
    const key = kind === "source" ? `source:${r.source}` : `${kind}:${r.source_ref}`;
    const name = kind === "bot" ? bots.get(r.source_ref)?.name ?? "Deleted bot" : kind === "agent" ? agents.get(r.source_ref)?.name ?? "Deleted agent" : SOURCE_NAME[r.source] ?? r.source;
    const s = actors.get(key) ?? actors.set(key, { key, kind, id: kind === "source" ? null : r.source_ref, name, buys: 0, sells: 0, closed: 0, wins: 0, losses: 0, net: 0, volume: 0, winPct: [], lossPct: [], coins: {} }).get(key)!;
    const value = Number(r.filled_quantity ?? 0) * Number(r.avg_fill_price ?? 0) || Number(r.notional_usd ?? 0);
    s.volume += value; volume += value;
    const c = coins.get(r.symbol) ?? coins.set(r.symbol, { symbol: r.symbol, net: 0, closed: 0, losses: 0, wins: 0 }).get(r.symbol)!;
    if (r.side === "buy") { s.buys++; continue; }
    s.sells++;
    const pnl = Number(r.realized_pnl ?? 0);
    const cost = value - pnl;
    const pct = cost > 0 ? (pnl / cost) * 100 : 0;
    s.closed++; closed++; c.closed++;
    s.net += pnl; net += pnl; c.net += pnl; s.coins[r.symbol] = (s.coins[r.symbol] ?? 0) + pnl;
    if (pnl > 0) { s.wins++; wins++; c.wins++; s.winPct.push(pct); } else if (pnl < 0) { s.losses++; c.losses++; s.lossPct.push(-pct); }
  }

  const decisions: Decision[] = [];
  for (const s of actors.values()) {
    if (s.kind === "source" || !s.id) continue;
    const kind = s.kind as "bot" | "agent";
    const rec = kind === "bot" ? bots.get(s.id) : agents.get(s.id);
    if (!rec) continue;
    const winRate = s.closed ? s.wins / s.closed : 0;
    const aw = avg(s.winPct), al = avg(s.lossPct);
    const running = ["running", "queued"].includes(rec.status);
    const curSl = Number(kind === "bot" ? rec.params?.stop_loss_pct ?? 0 : rec.strategy?.stopLossPct ?? 0);
    const curAmt = Number(kind === "bot" ? rec.params?.amount_usd ?? 0 : rec.strategy?.tradeUsd ?? 0);
    if (running && s.closed >= 3 && s.net < 0 && winRate < 0.4) {
      decisions.push({ title: `Turn off ${s.name}`, why: `${s.losses} of ${s.closed} closed trades lost (win rate ${Math.round(winRate * 100)}%), net ${s.net < 0 ? "-" : ""}$${Math.abs(r2(s.net))}. Pausing it keeps its open positions but stops new buys.`, safe: true, action: { type: "pause", kind, id: s.id, name: s.name } });
      continue;
    }
    if (s.losses >= 2 && al >= 2 && al > aw * 1.5) {
      const sl = Math.max(1, Math.round(Math.max(aw * 1.2, al * 0.6) * 10) / 10);
      if (!curSl || curSl > sl) decisions.push({ title: `Tighter stop-loss for ${s.name}: −${sl}%`, why: `Its losses average −${r2(al)}% while wins average +${r2(aw)}%. ${curSl ? `Current stop-loss −${curSl}%.` : "It has no stop-loss now."} Cutting losers at −${sl}% keeps one loss from erasing several wins.`, safe: true, action: { type: "edit", kind, id: s.id, name: s.name, edit: { stopLossPct: sl } } });
    }
    if (s.closed >= 3 && winRate >= 0.65 && s.net > 0 && curAmt > 0) {
      const amt = Math.round(curAmt * 1.25 * 100) / 100;
      decisions.push({ title: `Give ${s.name} more per trade: $${curAmt} → $${amt}`, why: `It won ${s.wins} of ${s.closed} closed trades (${Math.round(winRate * 100)}%), net +$${r2(s.net)}. A 25% larger size lets the winner do more; this adds risk, so it's never applied automatically.`, safe: false, action: { type: "edit", kind, id: s.id, name: s.name, edit: { amountUsd: amt } } });
    }
  }
  for (const c of coins.values()) {
    if (c.losses >= 3 && c.net < 0 && c.wins <= c.losses / 3) {
      decisions.push({ title: `Avoid ${c.symbol} for 7 days`, why: `${c.losses} losing trades vs ${c.wins} winning on ${c.symbol}, net -$${Math.abs(r2(c.net))}. Adds a point so no bot or prompt buys it for a week — only if you click it (points are never added on their own).`, safe: false, action: { type: "point", name: `Avoid ${c.symbol}`, text: `Never buy ${c.symbol} for 7 days (it kept losing).` } });
    }
  }

  // Idle running bots (only meaningful over a day or more).
  const idle = h >= 24 ? await q<any>(`SELECT name FROM trading_bots b WHERE user_id=$1 AND status='running' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id=b.user_id AND o.source='bot' AND o.source_ref=b.id::text AND o.created_at > now() - make_interval(hours => $2::int)) LIMIT 10`, [userId, Math.ceil(h)]).catch(() => []) : [];

  const by = [...actors.values()].sort((a, b) => b.net - a.net).map((s) => ({ name: s.name, kind: s.kind, buys: s.buys, sells: s.sells, closed: s.closed, wins: s.wins, losses: s.losses, net: r2(s.net), winRate: s.closed ? Math.round((s.wins / s.closed) * 100) : null, avgWinPct: r2(avg(s.winPct)), avgLossPct: r2(avg(s.lossPct)) }));
  const coinList = [...coins.values()].sort((a, b) => b.net - a.net).map((c) => ({ ...c, net: r2(c.net) }));
  const stats = {
    hours: h, orders: rows.length, closed, wins, net: r2(net), volume: r2(volume), winRate: closed ? Math.round((wins / closed) * 100) : null,
    best: by[0] && by[0].net > 0 ? by[0] : null, worst: by.length && by[by.length - 1].net < 0 ? by[by.length - 1] : null,
    actors: by.slice(0, 40), coins: coinList.slice(0, 40), idle: idle.map((x: any) => x.name),
  };
  return { stats, decisions, summary: summarize(stats, decisions) };
}

export function summarize(s: any, d: Decision[]) {
  const span = s.hours >= 48 ? `${Math.round(s.hours / 24)} days` : `${s.hours} hour${s.hours === 1 ? "" : "s"}`;
  if (!s.orders) return `No filled trades in the last ${span}, so there's nothing to learn from yet.${s.idle?.length ? ` Running but idle: ${s.idle.join(", ")}.` : ""}`;
  const parts = [`Last ${span}: ${s.orders} filled orders, ${s.closed} closed trade${s.closed === 1 ? "" : "s"}${s.winRate != null ? ` (${s.winRate}% won)` : ""}, realized ${s.net >= 0 ? "+" : "-"}$${Math.abs(s.net).toFixed(2)}.`];
  if (s.best) parts.push(`Best: ${s.best.name} ${s.best.net >= 0 ? "+" : ""}$${s.best.net}.`);
  if (s.worst) parts.push(`Worst: ${s.worst.name} -$${Math.abs(s.worst.net)}.`);
  if (s.idle?.length) parts.push(`Running but no trades: ${s.idle.slice(0, 4).join(", ")}${s.idle.length > 4 ? "…" : ""}.`);
  parts.push(d.length ? `${d.length} suggested change${d.length === 1 ? "" : "s"} below.` : "Nothing needs changing right now.");
  return parts.join(" ");
}

export async function createUpdate(userId: string, hours: number, source: "manual" | "record" = "manual") {
  const a = await analyze(userId, hours);
  const row = await one<any>("INSERT INTO trade_updates (user_id, source, hours, stats, decisions) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [userId, source, a.stats.hours, JSON.stringify({ ...a.stats, summary: a.summary }), JSON.stringify(a.decisions)]);
  await publishUpdate(userId);
  return row;
}

/**
 * "Update": everything that made money, from the first trade up to the moment the button is pressed.
 * Which bots/agents/sources, coins, hours of the day and settings the profit came from (with their losses alongside,
 * so the picture is honest), plus suggestions to do more of what works. Nothing is applied until you press Apply.
 */
export async function analyzeProfitable(userId: string) {
  const asOf = new Date();
  const rows = await q<any>(
    `SELECT o.source, o.source_ref, o.realized_pnl, o.filled_quantity, o.avg_fill_price, o.notional_usd, o.updated_at, a.symbol
       FROM orders o JOIN assets a ON a.id=o.asset_id
      WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.source <> 'system' AND o.updated_at <= $2`, [userId, asOf]);
  const botIds = [...new Set(rows.filter((r) => r.source === "bot" && r.source_ref).map((r) => r.source_ref))];
  const agentIds = [...new Set(rows.filter((r) => r.source === "agent" && r.source_ref).map((r) => r.source_ref))];
  const bots = new Map((botIds.length ? await q<any>("SELECT id, name, status, params FROM trading_bots WHERE user_id=$1 AND id::text = ANY($2)", [userId, botIds]) : []).map((b) => [b.id, b]));
  const agents = new Map((agentIds.length ? await q<any>("SELECT id, name, status, strategy FROM agents WHERE user_id=$1 AND id::text = ANY($2)", [userId, agentIds]) : []).map((a) => [a.id, a]));

  type G = { name: string; kind: string; id: string | null; won: number; lost: number; wins: number; losses: number; pct: number[]; best: number; coins: Record<string, number> };
  const mk = (name: string, kind = "", id: string | null = null): G => ({ name, kind, id, won: 0, lost: 0, wins: 0, losses: 0, pct: [], best: 0, coins: {} });
  const actors = new Map<string, G>(), coins = new Map<string, G>(), hours = new Map<number, G>(), ways = new Map<string, G>(), setups = new Map<string, G>();
  let won = 0, lost = 0, wins = 0, losses = 0, first: Date | null = null;
  const add = (g: G, pnl: number, pct: number, sym: string) => {
    if (pnl > 0) { g.won += pnl; g.wins++; g.pct.push(pct); g.best = Math.max(g.best, pnl); g.coins[sym] = (g.coins[sym] ?? 0) + pnl; }
    else if (pnl < 0) { g.lost += pnl; g.losses++; }
  };
  for (const r of rows) {
    const pnl = Number(r.realized_pnl ?? 0);
    const value = Number(r.filled_quantity ?? 0) * Number(r.avg_fill_price ?? 0) || Number(r.notional_usd ?? 0);
    const cost = value - pnl, pct = cost > 0 ? (pnl / cost) * 100 : 0;
    const at = new Date(r.updated_at);
    if (!first || at < first) first = at;
    if (pnl > 0) { won += pnl; wins++; } else if (pnl < 0) { lost += pnl; losses++; }
    const kind = (r.source === "bot" || r.source === "agent") && r.source_ref ? r.source : "source";
    const key = kind === "source" ? `source:${r.source}` : `${kind}:${r.source_ref}`;
    const rec = kind === "bot" ? bots.get(r.source_ref) : kind === "agent" ? agents.get(r.source_ref) : null;
    const name = kind === "bot" ? rec?.name ?? "Deleted bot" : kind === "agent" ? rec?.name ?? "Deleted agent" : SOURCE_NAME[r.source] ?? r.source;
    add(actors.get(key) ?? actors.set(key, mk(name, kind, kind === "source" ? null : r.source_ref)).get(key)!, pnl, pct, r.symbol);
    add(coins.get(r.symbol) ?? coins.set(r.symbol, mk(r.symbol)).get(r.symbol)!, pnl, pct, r.symbol);
    const hr = at.getUTCHours();
    add(hours.get(hr) ?? hours.set(hr, mk(`${String(hr).padStart(2, "0")}:00 UTC`)).get(hr)!, pnl, pct, r.symbol);
    const way = r.source === "bot" ? "Bots" : r.source === "agent" ? "Agents" : SOURCE_NAME[r.source] ?? r.source;
    add(ways.get(way) ?? ways.set(way, mk(way)).get(way)!, pnl, pct, r.symbol);
    if (kind === "bot" && rec?.params) {
      const tp = Number(rec.params.take_profit_pct), sl = Number(rec.params.stop_loss_pct), dip = Number(rec.params.dip_pct);
      const label = [Number.isFinite(dip) && dip > 0 ? `buy −${dip}% dip` : null, Number.isFinite(tp) && tp > 0 ? `sell +${tp}%` : null, Number.isFinite(sl) && sl > 0 ? `stop −${sl}%` : "no stop-loss"].filter(Boolean).join(", ");
      add(setups.get(label) ?? setups.set(label, mk(label)).get(label)!, pnl, pct, r.symbol);
    }
  }
  const out = (g: G) => ({ name: g.name, kind: g.kind, won: r2(g.won), lost: r2(g.lost), net: r2(g.won + g.lost), wins: g.wins, losses: g.losses, closed: g.wins + g.losses,
    winRate: g.wins + g.losses ? Math.round((g.wins / (g.wins + g.losses)) * 100) : null, avgWinPct: r2(avg(g.pct)), best: r2(g.best),
    topCoins: Object.entries(g.coins).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c) });
  const byWon = (m: Map<any, G>) => [...m.values()].filter((g) => g.wins > 0).sort((a, b) => b.won - a.won).map(out);

  const decisions: Decision[] = [];
  for (const g of actors.values()) {
    if (!g.id || (g.kind !== "bot" && g.kind !== "agent")) continue;
    const kind = g.kind as "bot" | "agent";
    const rec = kind === "bot" ? bots.get(g.id) : agents.get(g.id);
    if (!rec) continue;
    const closedN = g.wins + g.losses, rate = closedN ? g.wins / closedN : 0, net = g.won + g.lost;
    if (closedN < 3 || net <= 0 || rate < 0.6) continue; // only things that are really profitable overall
    const running = ["running", "queued"].includes(rec.status);
    const amt = Number(kind === "bot" ? rec.params?.amount_usd ?? 0 : rec.strategy?.tradeUsd ?? 0);
    if (!running && ["paused", "stopped", "configured"].includes(rec.status))
      decisions.push({ title: `Turn ${g.name} back on`, why: `It's ${rec.status} but made money: won ${g.wins} of ${closedN} sales (${Math.round(rate * 100)}%), net +$${r2(net)}. Turning it on means it buys again, so this waits for you.`, safe: false, action: { type: "resume", kind, id: g.id, name: g.name } });
    else if (running && rate >= 0.65 && amt > 0)
      decisions.push({ title: `Give ${g.name} more per trade: $${amt} → $${r2(amt * 1.25)}`, why: `Profitable so far: won ${g.wins} of ${closedN} sales (${Math.round(rate * 100)}%), net +$${r2(net)}. A 25% larger size lets it make more; this adds risk, so it's never applied on its own.`, safe: false, action: { type: "edit", kind, id: g.id, name: g.name, edit: { amountUsd: r2(amt * 1.25) } } });
  }
  decisions.sort((a, b) => Number(b.why.match(/net \+\$([\d.]+)/)?.[1] ?? 0) - Number(a.why.match(/net \+\$([\d.]+)/)?.[1] ?? 0));

  const actorList = byWon(actors);
  const stats = {
    mode: "profit", asOf: asOf.toISOString(), since: first?.toISOString() ?? null,
    hours: first ? Math.max(1, Math.round((asOf.getTime() - first.getTime()) / 3_600_000)) : 0,
    orders: rows.length, closed: wins + losses, wins, losses, won: r2(won), lost: r2(lost), net: r2(won + lost),
    winRate: wins + losses ? Math.round((wins / (wins + losses)) * 100) : null,
    actors: actorList.slice(0, 40).map((a) => ({ ...a, net: a.won })), // the list shows profit made by each
    coins: byWon(coins).slice(0, 15), hoursOfDay: byWon(hours).slice(0, 6), ways: byWon(ways), setups: byWon(setups).slice(0, 6),
  };
  return { stats, decisions: decisions.slice(0, 25), summary: summarizeProfit(stats) };
}

const money = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export function summarizeProfit(s: any) {
  if (!s.wins) return "No sale has made a profit yet, so there's nothing profitable to learn from so far.";
  const p = [`Up to now: ${s.wins.toLocaleString()} sales made a profit, ${money(s.won)} in total (${s.winRate}% of ${s.closed.toLocaleString()} sales won; the other ${s.losses.toLocaleString()} lost ${money(s.lost)}, so all sales together: ${money(s.net)}).`];
  if (s.actors[0]) p.push(`Most profit: ${s.actors.slice(0, 3).map((a: any) => `${a.name} ${money(a.won)}`).join(", ")}.`);
  if (s.ways?.length) p.push(`By way of trading: ${s.ways.slice(0, 4).map((w: any) => `${w.name} ${money(w.won)} won (${money(w.net)} after losses)`).join("; ")}.`);
  if (s.coins?.length) p.push(`Best coins: ${s.coins.slice(0, 5).map((c: any) => `${c.name} ${money(c.won)}`).join(", ")}.`);
  if (s.hoursOfDay?.length) p.push(`Most profitable hours: ${s.hoursOfDay.slice(0, 3).map((h: any) => h.name.replace(" UTC", "")).join(", ")} UTC.`);
  if (s.setups?.length) p.push(`Winning bot settings: ${s.setups[0].name} (${money(s.setups[0].won)} won, ${s.setups[0].winRate}% of sales).`);
  return p.join(" ");
}

export async function createProfitUpdate(userId: string) {
  const a = await analyzeProfitable(userId);
  const row = await one<any>("INSERT INTO trade_updates (user_id, source, hours, stats, decisions) VALUES ($1,'profit',$2,$3,$4) RETURNING *",
    [userId, a.stats.hours, JSON.stringify({ ...a.stats, summary: a.summary }), JSON.stringify(a.decisions)]);
  await publishUpdate(userId);
  return row;
}

/** An applied suggestion is stored as { line, at } (older rows: just the line). */
export const appliedLine = (v: any): string => (typeof v === "string" ? v : v?.line ?? "");
async function publishUpdate(userId: string) {
  const { publish } = await import("./realtime");
  await publish(`user:${userId}`, "update", {}).catch(() => {});
}

export async function listUpdates(userId: string, limit = 10) {
  return q<any>("SELECT * FROM trade_updates WHERE user_id=$1 ORDER BY id DESC LIMIT $2", [userId, limit]);
}

/** Apply one proposed decision (index) of an update. Returns a one-line result, stored on the update. */
export async function applyDecision(userId: string, updateId: number, index: number, isOwner: boolean) {
  const u = await one<any>("SELECT * FROM trade_updates WHERE id=$1 AND user_id=$2", [updateId, userId]);
  if (!u) throw new HttpError(404, "Update not found");
  const d: Decision | undefined = u.decisions?.[index];
  if (!d) throw new HttpError(404, "That suggestion doesn't exist");
  if (u.applied?.[index]) return { line: appliedLine(u.applied[index]), already: true };
  const line = await runAction(userId, d.action, isOwner);
  await q("UPDATE trade_updates SET applied = applied || jsonb_build_object($3::text, jsonb_build_object('line', $4::text, 'at', now())) WHERE id=$1 AND user_id=$2", [updateId, userId, String(index), line]);
  await publishUpdate(userId);
  return { line, already: false };
}

export async function runAction(userId: string, a: Action, isOwner: boolean): Promise<string> {
  if (a.type === "pause" || a.type === "resume") {
    const { runControl } = await import("./ai/control");
    const row = a.kind === "bot" ? await one<any>("SELECT status FROM trading_bots WHERE id=$1 AND user_id=$2", [a.id, userId]) : await one<any>("SELECT status FROM agents WHERE id=$1 AND user_id=$2", [a.id, userId]);
    if (!row) return `${a.name} no longer exists.`;
    return (await runControl(userId, a.type, [{ kind: a.kind, id: a.id, name: a.name, status: row.status }], isOwner)).join(" ").replace(/^•\s*/, "");
  }
  if (a.type === "edit") {
    const { applyEdits } = await import("./ai/bulk-edit");
    return (await applyEdits(userId, [{ kind: a.kind, id: a.id, name: a.name }], a.edit)).join(" ").replace(/^•\s*/, "") || `${a.name}: unchanged.`;
  }
  const { createSkill } = await import("./skills");
  const r = await createSkill(userId, a.name, a.text, "point");
  return `Point added: “${r.skill.instructions}”${r.skill.expires_at ? ` (until ${new Date(r.skill.expires_at).toUTCString().slice(0, 22)})` : ""}.`;
}

/* ───────── Record mode ───────── */
export async function getRecording(userId: string) {
  return one<any>("SELECT * FROM trade_recording WHERE user_id=$1", [userId]);
}
export async function setRecording(userId: string, o: { active: boolean; everyMin?: number; autoApply?: boolean }) {
  const every = Math.max(1 / 60, Math.min(24 * 60, Number(o.everyMin ?? 60))); // down to every second
  return one<any>(
    `INSERT INTO trade_recording (user_id, active, every_min, auto_apply, started_at, next_run_at) VALUES ($1,$2,$3,$4,now(), now() + $3::numeric * interval '1 minute')
     ON CONFLICT (user_id) DO UPDATE SET active=$2, every_min=$3, auto_apply=COALESCE($4, trade_recording.auto_apply),
       started_at = CASE WHEN $2 AND NOT trade_recording.active THEN now() ELSE trade_recording.started_at END,
       next_run_at = CASE WHEN $2 THEN now() + $3::numeric * interval '1 minute' ELSE trade_recording.next_run_at END
     RETURNING *`, [userId, o.active, every, o.autoApply ?? false]);
}

const lastSig = new Map<string, string>();
/** Worker: every due recording produces an update (skipped when nothing traded), auto-applies safe changes if allowed, notifies. */
export async function runDueRecordings() {
  const due = await q<any>(`UPDATE trade_recording t SET next_run_at = now() + t.every_min * interval '1 minute', last_run_at=now()
      FROM (SELECT user_id, last_run_at AS prev_run FROM trade_recording WHERE active AND next_run_at <= now() FOR UPDATE SKIP LOCKED) p
     WHERE t.user_id=p.user_id RETURNING t.*, p.prev_run`);
  const { notify } = await import("./engine/engine");
  for (const r of due) {
    try {
      // Fast learning (every second / minute): only re-analyse when something new traded since the last run.
      if (Number(r.every_min) < 5 && r.prev_run) {
        const fresh = await one<any>("SELECT 1 FROM orders WHERE user_id=$1 AND updated_at > $2::timestamptz - interval '2 seconds' LIMIT 1", [r.user_id, r.prev_run]);
        if (!fresh) continue;
      }
      const hours = Math.max(1, Math.ceil(Math.max(Number(r.every_min) / 60, 6)));
      const a = await analyze(r.user_id, hours);
      const quiet = !a.stats.orders && !a.decisions.length;
      // Fast learning (every second / minute): only record and tell you when the suggestions actually change, so the
      // same advice isn't posted again every second.
      const sig = JSON.stringify(a.decisions.map((d: any) => [d.title ?? d.kind, d.target ?? d.ref ?? ""]));
      if (Number(r.every_min) < 5 && (quiet || lastSig.get(r.user_id) === sig)) continue;
      lastSig.set(r.user_id, sig);
      const row = await one<any>("INSERT INTO trade_updates (user_id, source, hours, stats, decisions) VALUES ($1,'record',$2,$3,$4) RETURNING id",
        [r.user_id, a.stats.hours, JSON.stringify({ ...a.stats, summary: a.summary }), JSON.stringify(a.decisions)]);
      const applied: string[] = [];
      if (r.auto_apply) {
        const role = (await one<{ role: string }>("SELECT role FROM users WHERE id=$1", [r.user_id]))?.role;
        for (const [i, d] of a.decisions.entries()) if (d.safe) applied.push((await applyDecision(r.user_id, row!.id, i, role === "super_admin")).line);
      }
      await publishUpdate(r.user_id);
      if (quiet) continue;
      const waiting = a.decisions.length - applied.length;
      await notify(r.user_id, "update", `Learning: ${a.decisions.length ? `${a.decisions.length} suggestion${a.decisions.length === 1 ? "" : "s"}` : "trading update"}`,
        `${a.summary}${applied.length ? ` Auto-applied ${applied.length} safe change${applied.length === 1 ? "" : "s"}.` : ""}${waiting ? ` ${waiting} waiting for you in Talk → Learn.` : ""}`, "/talk?update=1").catch(() => {});
    } catch (e: any) { console.error("[recording]", r.user_id, e?.message); }
  }
  return due.length;
}
