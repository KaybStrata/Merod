import "@/lib/server-only-shim";
import { one, q } from "../db";

/**
 * "Summarize everything" — one plain-words status of every single thing flowing through Merod for a time window:
 * money and P&L, switches, trades (by source, rejections), bots, AI bots, Auton, auto switches, auto trading / Modo,
 * Mimic, signals, skills / points / rules, schedules, e-wallets, alerts, Tomo, learning, Map, deposits / withdrawals,
 * notifications, and a "needs attention" list. Built only from the database, so it's exact and needs no AI key.
 * Ask for one area ("status of Auton and e-wallets") to get just those parts.
 */
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ago = (d: string | Date | null | undefined) => {
  if (!d) return "never";
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  return s < 90 ? `${Math.round(s)}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172_800 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86_400)}d ago`;
};
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const safe = async <T,>(f: () => Promise<T>, d: T): Promise<T> => { try { return await f(); } catch { return d; } };

export type Area = "system" | "money" | "switches" | "trades" | "bots" | "agents" | "auton" | "automodes" | "auto" | "mimic" | "signals" | "skills" | "schedules" | "ewallets" | "alerts" | "momo" | "learning" | "map" | "funding" | "notifications";
const AREA_WORDS: [Area, RegExp][] = [
  ["system", /\b(system|health|worker|speed|lag|regime|market mood)\b/], ["money", /\b(money|cash|portfolio|balance|p&l|pnl|profit|loss)\b/], ["switches", /\b(switch(es)?|settings|never[- ]block|emergency|master)\b/],
  ["trades", /\b(trades?|orders?|buys?|sells?|rejected|fills?)\b/], ["bots", /\bbots?\b/], ["agents", /\b(ai bots?|agents?|fleets?)\b/],
  ["auton", /\bauton\b/], ["automodes", /\bauto[\s-]?(switch|trainer|gainer|adjuster|scanner)/], ["auto", /\b(auto[\s-]?trading|modo)\b/],
  ["mimic", /\b(mimic|copy)\b/], ["signals", /\bsignals?\b/], ["skills", /\b(skills?|points?|rules?)\b/], ["schedules", /\bschedules?\b/],
  ["ewallets", /\be-?wallets?\b/], ["alerts", /\balerts?\b/], ["momo", /\b(momo|tomo|advisor|tips?)\b/], ["learning", /\b(learn(ing)?|links?|lessons?)\b/],
  ["map", /\bmaps?\b/], ["funding", /\b(deposits?|withdraw(al)?s?|funding|transfers?)\b/], ["notifications", /\bnotifications?\b/],
];

/** Is this a request for a summary / status update of Merod (not a command)? */
export function isSummaryRequest(text: string) {
  const t = text.toLowerCase().trim();
  if (/^(please\s+)?(buy|sell|create|make|build|set|turn|pause|resume|stop|start|cancel|delete|remove|add|enable|disable|switch|change|mimic|copy|alert|open)\b/.test(t)) return false;
  // "what happened to SOL" / "what's happening with NVDA" are market questions, not a Merod summary.
  if (/\bwhat('?s| is| has)? (happen(ed|ing)|going on|new)\b.*\b(to|with|in|for)\s+(?!my\b|me\b|merod\b|everything\b|it\b)[a-z$]/.test(t)) return false;
  return /\b(summar(y|ize|ise)|recap|overview|status (update|report)|daily report|update me|catch me up|brief me|briefing|what'?s (going on|happening|new)|what (happened|is happening|has happened)|everything|all (activity|of merod)|run ?down)\b/.test(t)
    || /^(status|update|updates|summary)\??$/.test(t);
}

/** "How is Auton doing?", "what's in my e-wallets", "any alerts?" — a question about one of the areas the bot status doesn't cover. */
const EXTRA: Area[] = ["system", "switches", "auton", "automodes", "signals", "skills", "schedules", "ewallets", "alerts", "momo", "learning", "map", "funding", "notifications"];
export function isAreaQuestion(text: string) {
  const t = text.toLowerCase().trim();
  if (/^(please\s+)?(buy|sell|create|make|build|set|turn|pause|resume|stop|start|cancel|delete|remove|add|enable|disable|switch|change|mimic|copy|alert me|open|run|learn|train|rule|skill|point)\b/.test(t)) return false;
  // "show my schedules / points / e-wallets" is answered by that area's own command, not the summary.
  if (/^(please\s+)?(show|list|view|see|open)\b/.test(t)) return false;
  if (!/\?|^(how|how's|hows|what|what's|whats|which|any|is|are|did|does|has|have|status|check)\b/.test(t)) return false;
  const a = areasOf(t);
  return a.length > 0 && a.some((x) => EXTRA.includes(x));
}

/** "last hour", "today", "this week", "30 minutes", "since yesterday" → seconds (default 24h). */
export function windowOf(text: string): { sec: number; label: string } {
  const t = text.toLowerCase();
  const m = t.match(/(\d+)\s*(min(ute)?s?|m\b|hours?|hrs?|h\b|days?|d\b|weeks?|w\b)/);
  if (m) {
    const n = Number(m[1]), u = m[2];
    const sec = u.startsWith("m") ? n * 60 : u.startsWith("h") ? n * 3600 : u.startsWith("d") ? n * 86_400 : n * 604_800;
    return { sec, label: `last ${n} ${u.startsWith("m") ? "min" : u.startsWith("h") ? (n === 1 ? "hour" : "hours") : u.startsWith("d") ? (n === 1 ? "day" : "days") : (n === 1 ? "week" : "weeks")}` };
  }
  if (/\b(last|past) hour\b|\bthis hour\b/.test(t)) return { sec: 3600, label: "last hour" };
  if (/\btoday\b/.test(t)) { const s = Math.max(60, Math.round((Date.now() - new Date().setHours(0, 0, 0, 0)) / 1000)); return { sec: s, label: "today" }; }
  if (/\b(this|last|past) week\b|\bweekly\b/.test(t)) return { sec: 604_800, label: "last 7 days" };
  if (/\b(this|last|past) month\b|\bmonthly\b/.test(t)) return { sec: 2_592_000, label: "last 30 days" };
  return { sec: 86_400, label: "last 24 hours" };
}

export function areasOf(text: string): Area[] {
  const t = text.toLowerCase();
  if (/\b(everything|all|whole|entire|overall|merod)\b/.test(t)) return [];
  return AREA_WORDS.filter(([, re]) => re.test(t)).map(([a]) => a);
}

export async function summarizeEverything(userId: string, text: string): Promise<string> {
  const { sec, label } = windowOf(text);
  const focus = areasOf(text);
  const want = (a: Area) => !focus.length || focus.includes(a);
  const since = new Date(Date.now() - sec * 1000);
  const out: string[] = [];
  const attention: string[] = [];
  const now = new Date().toLocaleString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, month: "short", day: "numeric" });
  out.push(`📋 ${focus.length ? "Status" : "Everything in Merod"} — ${label} (as of ${now})`);

  // ── Money
  if (want("money")) {
    const cash = await safe(() => one<any>("SELECT COALESCE(SUM(cash_balance) FILTER (WHERE kind='paper'),0) AS paper, COALESCE(SUM(cash_balance) FILTER (WHERE kind<>'paper'),0) AS live FROM trading_accounts WHERE user_id=$1", [userId]), null);
    const pos = await safe(() => one<any>(`SELECT COUNT(*)::int AS n, COALESCE(SUM(p.quantity * a.last_price),0) AS value, COALESCE(SUM(p.quantity * (a.last_price - p.avg_cost)),0) AS upnl
      FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.user_id=$1 AND p.quantity > 0`, [userId]), null);
    const pnl = await safe(() => one<any>(`SELECT COALESCE(SUM(realized_pnl) FILTER (WHERE side='sell'),0) AS realized, COUNT(*) FILTER (WHERE side='sell' AND realized_pnl > 0)::int AS wins,
      COUNT(*) FILTER (WHERE side='sell' AND realized_pnl < 0)::int AS losses FROM orders WHERE user_id=$1 AND status IN ('filled','partially_filled') AND updated_at >= $2`, [userId, since]), null);
    out.push(`\n💰 Money`);
    out.push(`• Cash: ${money(Number(cash?.paper ?? 0))} paper${Number(cash?.live ?? 0) ? ` · ${money(Number(cash.live))} real` : ""}. Holdings: ${plural(pos?.n ?? 0, "position")} worth ${money(Number(pos?.value ?? 0))}.`);
    out.push(`• Real profit (sold trades, ${label}): ${signed(Number(pnl?.realized ?? 0))} — ${pnl?.wins ?? 0} won, ${pnl?.losses ?? 0} lost. Open positions are ${signed(Number(pos?.upnl ?? 0))} right now (not profit until sold).`);
  }

  // ── Switches
  if (want("switches")) {
    const r = await safe(() => one<any>("SELECT bot_trading, never_block, trading_halted FROM risk_settings WHERE user_id=$1", [userId]), null);
    const au = await safe(() => one<any>("SELECT active, every_sec FROM auton_settings WHERE user_id=$1", [userId]), null);
    const adv = await safe(() => one<any>("SELECT active FROM advisor_settings WHERE user_id=$1", [userId]), null);
    const at = await safe(() => one<any>("SELECT enabled, modo_autopilot FROM auto_trading WHERE user_id=$1", [userId]), null);
    const modes = await safe(() => q<any>("SELECT mode FROM auto_modes WHERE user_id=$1 AND scope='all' AND active", [userId]), [] as any[]);
    const tr = await safe(() => one<any>("SELECT enabled FROM auto_training_settings WHERE user_id=$1", [userId]), null);
    const on = [...modes.map((m) => m.mode).filter((m) => m !== "trainer"), ...((tr ? tr.enabled : true) ? ["trainer"] : [])];
    out.push(`\n🎛️ Switches`);
    out.push(`• Bot trading: ${r?.bot_trading === false ? "OFF" : "ON"} · Never block: ${r?.never_block ? "on" : "off"} · Emergency stop: ${r?.trading_halted ? "ENGAGED" : "off"}`);
    out.push(`• Auton: ${au?.active ? `on (every ${au.every_sec}s)` : "off"} · Tomo: ${adv?.active === false ? "off" : adv ? "on" : "off"} · Auto trading: ${at?.enabled ? "on" : "off"} · Modo autopilot: ${at?.modo_autopilot ? "on" : "off"}`);
    out.push(`• Auto switches on: ${on.length ? on.map((m) => `auto ${m}`).join(", ") : "none"}`);
    if (r?.trading_halted) attention.push("Your emergency stop is engaged — nothing automated trades until you turn it off (Settings → Risk).");
    if (r?.bot_trading === false) attention.push("Bot trading is OFF (master switch) — bots, AI bots and Auton won't trade.");
  }

  // ── Trades
  if (want("trades")) {
    const by = await safe(() => q<any>(`SELECT source, side, COUNT(*)::int AS n, COALESCE(SUM(filled_quantity*avg_fill_price),0) AS usd FROM orders
      WHERE user_id=$1 AND status IN ('filled','partially_filled') AND updated_at >= $2 GROUP BY source, side`, [userId, since]), [] as any[]);
    const rej = await safe(() => q<any>(`SELECT status_reason, COUNT(*)::int AS n FROM orders WHERE user_id=$1 AND status IN ('rejected','failed') AND updated_at >= $2 GROUP BY status_reason ORDER BY n DESC LIMIT 3`, [userId, since]), [] as any[]);
    const pend = await safe(() => one<any>(`SELECT COUNT(*) FILTER (WHERE status='pending_approval')::int AS approval, COUNT(*) FILTER (WHERE status IN ('validated','submitted','partially_filled'))::int AS open FROM orders WHERE user_id=$1`, [userId]), null);
    const buys = by.filter((x) => x.side === "buy").reduce((a, x) => a + x.n, 0), sells = by.filter((x) => x.side === "sell").reduce((a, x) => a + x.n, 0);
    const SRC: Record<string, string> = { bot: "bots", agent: "AI bots", prompt: "prompts", manual: "you", auto: "auto trading / Modo", copy: "Mimic", signal: "signals", shortcut: "shortcuts", conditional: "conditional orders", system: "Merod" };
    const bySrc = new Map<string, number>();
    for (const x of by) bySrc.set(x.source, (bySrc.get(x.source) ?? 0) + x.n);
    out.push(`\n🔁 Trades`);
    out.push(`• ${plural(buys, "buy")} and ${plural(sells, "sell")} filled (${money(by.reduce((a, x) => a + Number(x.usd), 0))} traded)${bySrc.size ? ` — ${[...bySrc.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${SRC[s] ?? s} ${n}`).join(", ")}` : ""}.`);
    const nRej = rej.reduce((a, x) => a + x.n, 0);
    if (nRej) out.push(`• ${plural(nRej, "order")} rejected — most common: ${rej.map((x) => `“${String(x.status_reason ?? "unknown").slice(0, 70)}” ×${x.n}`).join("; ")}.`);
    if (pend?.approval) { out.push(`• ${plural(pend.approval, "order")} waiting for your approval.`); attention.push(`${plural(pend.approval, "order")} waiting for your approval (Portfolio → Orders).`); }
    if (pend?.open) out.push(`• ${plural(pend.open, "open order")} working.`);
    if (nRej >= 10) attention.push(`${nRej} orders were rejected ${label} — top reason: “${String(rej[0]?.status_reason ?? "").slice(0, 80)}”.`);
  }

  // ── Bots
  if (want("bots")) {
    const bots = await safe(() => q<any>("SELECT status, COUNT(*)::int AS n FROM trading_bots WHERE user_id=$1 GROUP BY status", [userId]), [] as any[]);
    const top = await safe(() => q<any>(`SELECT b.name, COALESCE(SUM(o.realized_pnl),0) AS pnl, COUNT(o.id) FILTER (WHERE o.side='sell')::int AS sells FROM trading_bots b
      JOIN orders o ON o.source='bot' AND o.source_ref=b.id::text AND o.status IN ('filled','partially_filled') AND o.updated_at >= $2
      WHERE b.user_id=$1 GROUP BY b.name ORDER BY pnl DESC`, [userId, since]), [] as any[]);
    const warns = await safe(() => q<any>(`SELECT b.name, l.message, l.created_at FROM trading_bots b
      CROSS JOIN LATERAL (SELECT message, created_at FROM bot_activity_logs WHERE bot_id=b.id AND created_at >= $2 AND level IN ('warning','error') ORDER BY created_at DESC LIMIT 20) l
      WHERE b.user_id=$1 ORDER BY l.created_at DESC LIMIT 200`, [userId, since]), [] as any[]);
    const c = (s: string) => bots.find((x) => x.status === s)?.n ?? 0;
    out.push(`\n🤖 Bots`);
    out.push(`• ${c("running")} running, ${c("paused")} paused${c("halted") + c("error") ? `, ${c("halted") + c("error")} stopped by a problem` : ""} (${bots.reduce((a, x) => a + x.n, 0)} total).`);
    if (top.length) {
      out.push(`• Best: ${top.slice(0, 3).map((x) => `${x.name} ${signed(Number(x.pnl))}`).join(" · ")}`);
      const worst = top.filter((x) => Number(x.pnl) < 0).slice(-2);
      if (worst.length) out.push(`• Worst: ${worst.map((x) => `${x.name} ${signed(Number(x.pnl))}`).join(" · ")}`);
    } else out.push(`• No bot trades ${label}.`);
    if (warns.length) {
      const distinct = [...new Map(warns.map((w) => [String(w.message).replace(/\d+/g, "#"), w])).values()].slice(0, 3);
      out.push(`• ${plural(warns.length, "warning")} — latest: ${distinct.map((w) => `${w.name}: ${String(w.message).slice(0, 90)}`).join(" | ")}`);
    }
    if (c("halted") + c("error")) attention.push(`${plural(c("halted") + c("error"), "bot")} stopped by a problem — open Bots to restart or delete.`);
  }

  // ── AI bots
  if (want("agents")) {
    const ag = await safe(() => q<any>("SELECT status, COUNT(*)::int AS n FROM agents WHERE user_id=$1 AND status <> 'archived' GROUP BY status", [userId]), [] as any[]);
    if (ag.length || focus.includes("agents")) {
      const ev = await safe(() => q<any>(`SELECT e.title, g.name FROM agent_events e JOIN agents g ON g.id=e.agent_id WHERE e.user_id=$1 AND e.created_at >= $2 AND e.kind IN ('execution','decision','warning') ORDER BY e.id DESC LIMIT 3`, [userId, since]), [] as any[]);
      out.push(`\n🧠 AI bots`);
      out.push(`• ${ag.map((x) => `${x.n} ${String(x.status).replace("_", " ")}`).join(", ") || "none"}.`);
      if (ev.length) out.push(`• Latest: ${ev.map((e) => `${e.name}: ${String(e.title).slice(0, 80)}`).join(" | ")}`);
      const blocked = ag.find((x) => x.status === "risk_blocked")?.n ?? 0;
      if (blocked) attention.push(`${plural(blocked, "AI bot")} blocked by a loss limit.`);
    }
  }

  // ── Auton
  if (want("auton")) {
    const s = await safe(() => one<any>("SELECT active, every_sec, max_capital_usd, max_bots, goals, last_run_at FROM auton_settings WHERE user_id=$1", [userId]), null);
    const bots = await safe(() => one<any>("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE b.status='running')::int AS running FROM auton_assets a JOIN trading_bots b ON b.id::text=a.ref_id WHERE a.user_id=$1 AND a.kind='bot'", [userId]), null);
    const ev = await safe(() => q<any>("SELECT kind, title FROM auton_events WHERE user_id=$1 AND created_at >= $2 AND kind IN ('decision','execution','warning') ORDER BY id DESC LIMIT 4", [userId, since]), [] as any[]);
    if (s || focus.includes("auton")) {
      out.push(`\n⚙️ Auton`);
      out.push(`• ${s?.active ? "ON" : "off"}${s ? ` · ${Number(s.max_capital_usd) ? `budget ${money(Number(s.max_capital_usd))}` : "no budget limit"} · checks every ${s.every_sec}s · last check ${ago(s.last_run_at)}` : ""}. Its bots: ${bots?.running ?? 0} running of ${bots?.n ?? 0}.`);
      if (s?.goals) out.push(`• Goals: ${String(s.goals).split("\n")[0].slice(0, 140)}`);
      if (ev.length) out.push(`• Latest: ${ev.map((e) => String(e.title).slice(0, 90)).join(" | ")}`);
    }
  }

  // ── Auto switches
  if (want("automodes")) {
    const m = await safe(() => q<any>("SELECT mode, scope, active, last_note, last_run_at FROM auto_modes WHERE user_id=$1 AND active ORDER BY mode", [userId]), [] as any[]);
    if (m.length || focus.includes("automodes")) {
      out.push(`\n🔄 Auto switches`);
      if (!m.length) out.push("• None on (the trainer follows its own setting).");
      for (const x of m.slice(0, 6)) out.push(`• Auto ${x.mode}${x.scope !== "all" ? " (one bot)" : ""}: ${x.last_note ? `${String(x.last_note).slice(0, 110)} (${ago(x.last_run_at)})` : "nothing to do yet"}`);
    }
  }

  // ── Auto trading / Modo
  if (want("auto")) {
    const at = await safe(() => one<any>(`SELECT (SELECT COUNT(*)::int FROM auto_trades WHERE user_id=$1 AND status='open') AS open,
      (SELECT COUNT(*)::int FROM auto_trades WHERE user_id=$1 AND closed_at >= $2) AS closed,
      (SELECT COALESCE(AVG(return_pct),0) FROM auto_trades WHERE user_id=$1 AND closed_at >= $2) AS avg,
      (SELECT COUNT(*)::int FROM modo_ideas WHERE user_id=$1 AND created_at >= $2) AS ideas`, [userId, since]), null);
    if (at && (at.open || at.closed || at.ideas || focus.includes("auto"))) {
      out.push(`\n⚡ Auto trading & Modo`);
      out.push(`• ${plural(at.open, "open auto trade")}, ${at.closed} closed ${label}${at.closed ? ` (average ${Number(at.avg) >= 0 ? "+" : ""}${Number(at.avg).toFixed(2)}%)` : ""}. Modo had ${plural(at.ideas, "idea")}.`);
    }
  }

  // ── Mimic
  if (want("mimic")) {
    const f = await safe(() => one<any>(`SELECT COUNT(*) FILTER (WHERE status='active')::int AS active, COUNT(*) FILTER (WHERE last_error IS NOT NULL AND status='active')::int AS errs FROM copy_follows WHERE follower_id=$1`, [userId]), null);
    const ev = await safe(() => one<any>(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE e.status IN ('copied','filled','placed'))::int AS ok FROM copy_trade_events e JOIN copy_follows f ON f.id=e.follow_id WHERE f.follower_id=$1 AND e.created_at >= $2`, [userId, since]), null);
    if ((f?.active ?? 0) || (ev?.n ?? 0) || focus.includes("mimic")) {
      out.push(`\n🪞 Mimic`);
      out.push(`• Mimicking ${plural(f?.active ?? 0, "trader")}; ${ev?.n ?? 0} of their trades seen ${label}, ${ev?.ok ?? 0} copied.`);
      if (f?.errs) attention.push(`${plural(f.errs, "Mimic follow")} with errors — check Mimic.`);
    }
  }

  // ── Signals
  if (want("signals")) {
    const s = await safe(() => one<any>(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status IN ('rejected','failed','error'))::int AS bad FROM signal_events WHERE user_id=$1 AND created_at >= $2`, [userId, since]), null);
    if ((s?.n ?? 0) || focus.includes("signals")) { out.push(`\n📡 Signal bots`); out.push(`• ${plural(s?.n ?? 0, "signal")} received ${label}${s?.bad ? `, ${s.bad} rejected` : ""}.`); }
  }

  // ── Skills / points / rules
  if (want("skills")) {
    const sk = await safe(() => q<any>("SELECT kind, name, active, scope FROM skills WHERE user_id=$1 AND (expires_at IS NULL OR expires_at > now()) ORDER BY kind, active DESC", [userId]), [] as any[]);
    if (sk.length || focus.includes("skills")) {
      out.push(`\n🪄 Skills, points & rules`);
      if (!sk.length) out.push("• None. Nothing is added unless you ask.");
      for (const kind of ["skill", "point", "rule"]) {
        const rows = sk.filter((x) => x.kind === kind);
        if (rows.length) out.push(`• ${kind[0].toUpperCase() + kind.slice(1)}s: ${rows.filter((x) => x.active).length} on of ${rows.length}${rows.filter((x) => x.active).length ? ` — ${rows.filter((x) => x.active).slice(0, 4).map((x) => x.name).join(", ")}` : ""}`);
      }
    }
  }

  // ── Schedules
  if (want("schedules")) {
    const s = await safe(() => q<any>("SELECT label, prompt, next_run_at, last_run_at, last_result, active FROM prompt_schedules WHERE user_id=$1 ORDER BY active DESC, next_run_at LIMIT 20", [userId]), [] as any[]);
    if (s.length || focus.includes("schedules")) {
      out.push(`\n🗓️ Schedules`);
      const act = s.filter((x) => x.active);
      out.push(`• ${act.length} active of ${s.length}.${act[0] ? ` Next: “${String(act[0].label ?? act[0].prompt).slice(0, 60)}” ${new Date(act[0].next_run_at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", hour12: true })}.` : ""}`);
      const ran = s.filter((x) => x.last_run_at && new Date(x.last_run_at) >= since);
      if (ran.length) out.push(`• Ran ${label}: ${ran.slice(0, 3).map((x) => `“${String(x.label ?? x.prompt).slice(0, 40)}” → ${String(x.last_result ?? "done").slice(0, 60)}`).join(" | ")}`);
    }
  }

  // ── E-wallets
  if (want("ewallets")) {
    const w = await safe(() => q<any>("SELECT name, balance FROM e_wallets WHERE user_id=$1 ORDER BY balance DESC", [userId]), [] as any[]);
    if (w.length || focus.includes("ewallets")) {
      const e = await safe(() => one<any>("SELECT COUNT(*)::int AS n, COALESCE(SUM(amount) FILTER (WHERE amount > 0),0) AS inn FROM e_wallet_entries WHERE user_id=$1 AND created_at >= $2", [userId, since]), null);
      out.push(`\n🐷 E-wallets`);
      out.push(`• ${w.length ? `${money(w.reduce((a, x) => a + Number(x.balance), 0))} across ${plural(w.length, "e-wallet")}: ${w.slice(0, 4).map((x) => `${x.name} ${money(Number(x.balance))}`).join(", ")}` : "None yet"}.${e?.n ? ` ${money(Number(e.inn))} channelled in ${label}.` : ""}`);
    }
  }

  // ── Alerts
  if (want("alerts")) {
    const a = await safe(() => one<any>(`SELECT COUNT(*) FILTER (WHERE triggered_at IS NULL)::int AS active, COUNT(*) FILTER (WHERE triggered_at >= $2)::int AS fired FROM price_alerts WHERE user_id=$1`, [userId, since]), null);
    if ((a?.active ?? 0) || (a?.fired ?? 0) || focus.includes("alerts")) { out.push(`\n🔔 Alerts`); out.push(`• ${plural(a?.active ?? 0, "price alert")} waiting, ${a?.fired ?? 0} triggered ${label}.`); }
  }

  // ── Tomo (Advisor)
  if (want("momo")) {
    const t = await safe(() => q<any>("SELECT title FROM advisor_tips WHERE user_id=$1 AND created_at >= $2 AND dismissed_at IS NULL AND applied_at IS NULL ORDER BY priority, id DESC LIMIT 3", [userId, since]), [] as any[]);
    const n = await safe(() => one<any>("SELECT COUNT(*)::int AS n FROM advisor_tips WHERE user_id=$1 AND created_at >= $2", [userId, since]), null);
    if ((n?.n ?? 0) || focus.includes("momo")) { out.push(`\n💡 Tomo`); out.push(`• ${plural(n?.n ?? 0, "tip")} ${label}${t.length ? ` — ${t.map((x) => `“${String(x.title).slice(0, 70)}”`).join(" | ")}` : ""}.`); }
  }

  // ── Learning
  if (want("learning")) {
    const m = await safe(() => one<any>("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status='learned')::int AS learned FROM training_materials WHERE user_id=$1 AND created_at >= $2", [userId, since]), null);
    const u = await safe(() => one<any>("SELECT COUNT(*)::int AS n FROM trade_updates WHERE user_id=$1 AND created_at >= $2", [userId, since]), null);
    const rec = await safe(() => one<any>("SELECT active FROM trade_recording WHERE user_id=$1", [userId]), null);
    const adj = await safe(() => one<any>("SELECT COUNT(*)::int AS n FROM training_adjustments WHERE user_id=$1 AND created_at >= $2 AND status='applied'", [userId, since]), null);
    if ((m?.n ?? 0) || (u?.n ?? 0) || (adj?.n ?? 0) || rec?.active || focus.includes("learning")) {
      out.push(`\n📚 Learning`);
      out.push(`• ${plural(m?.n ?? 0, "link/file")} studied (${m?.learned ?? 0} with lessons), ${plural(u?.n ?? 0, "Learn analysis", )}, ${plural(adj?.n ?? 0, "auto-trainer change")} ${label}. Learning (continuous): ${rec?.active ? "on" : "off"}.`);
    }
  }

  // ── Map
  if (want("map")) {
    const m = await safe(() => q<any>("SELECT name, last_run FROM strategy_maps WHERE user_id=$1 AND last_run IS NOT NULL ORDER BY updated_at DESC LIMIT 5", [userId]), [] as any[]);
    const ran = m.filter((x) => x.last_run?.at && new Date(x.last_run.at) >= since);
    if (ran.length || focus.includes("map")) { out.push(`\n🗺️ Map`); out.push(ran.length ? `• Ran ${ran.map((x) => `“${x.name}” (${ago(x.last_run.at)}: ${String(x.last_run.lines?.[0] ?? "").slice(0, 60)})`).join(" | ")}` : `• No map runs ${label}.`); }
  }

  // ── Deposits / withdrawals
  if (want("funding")) {
    const f = await safe(() => q<any>("SELECT direction, status, COUNT(*)::int AS n, COALESCE(SUM(amount_usd),0) AS usd FROM funding_requests WHERE user_id=$1 AND created_at >= $2 GROUP BY direction, status", [userId, since]), [] as any[]);
    if (f.length || focus.includes("funding")) { out.push(`\n🏦 Deposits & withdrawals`); out.push(f.length ? `• ${f.map((x) => `${x.n} ${x.direction} ${x.status} (${money(Number(x.usd))})`).join(", ")}` : `• None ${label}.`); }
  }

  // ── Notifications
  if (want("notifications")) {
    const n = await safe(() => one<any>("SELECT COUNT(*) FILTER (WHERE read_at IS NULL)::int AS unread, COUNT(*) FILTER (WHERE created_at >= $2)::int AS recent FROM notifications WHERE user_id=$1", [userId, since]), null);
    const last = await safe(() => q<any>("SELECT title FROM notifications WHERE user_id=$1 AND created_at >= $2 ORDER BY id DESC LIMIT 3", [userId, since]), [] as any[]);
    if ((n?.recent ?? 0) || focus.includes("notifications")) { out.push(`\n📨 Notifications`); out.push(`• ${n?.recent ?? 0} ${label} (${n?.unread ?? 0} unread)${last.length ? ` — ${last.map((x) => `“${String(x.title).slice(0, 60)}”`).join(" | ")}` : ""}.`); }
  }

  // ── System health + market regime
  if (want("system")) {
    const hb = await safe(() => one<any>("SELECT last_seen_at, info FROM worker_heartbeats ORDER BY last_seen_at DESC LIMIT 1", []), null);
    const { marketRegime } = await import("../trade-quality");
    const rg = await safe(() => marketRegime(), null as any);
    out.push(`\n🩺 System & market`);
    if (rg) out.push(`• Market: crypto ${rg.crypto}${rg.btc != null ? ` (BTC ${rg.btc >= 0 ? "+" : ""}${rg.btc.toFixed(1)}%)` : ""} · stocks ${rg.stocks}${rg.spy != null ? ` (SPY ${rg.spy >= 0 ? "+" : ""}${rg.spy.toFixed(1)}%)` : ""}.`);
    if (!hb) out.push("• Worker: no heartbeat yet.");
    else {
      const age = (Date.now() - new Date(hb.last_seen_at).getTime()) / 1000;
      const loops = Object.entries(hb.info?.loops ?? {}) as [string, any][];
      const bad = loops.filter(([, l]) => l && (l.ok === false || (l.every && Date.now() - l.at > 3 * l.every + 15_000)));
      const slow = loops.filter(([, l]) => l?.every && l.ms > l.every).map(([n, l]) => `${n} ${Math.round(l.ms / 1000)}s`);
      out.push(`• Worker ${age < 60 ? "running" : `last seen ${Math.round(age / 60)} min ago`} · ${loops.length} jobs${bad.length ? ` · ${bad.length} with problems: ${bad.slice(0, 4).map(([n, l]) => `${n}${l.error ? ` (${String(l.error).slice(0, 50)})` : " (late)"}`).join(", ")}` : " · all healthy"}${slow.length ? ` · slow: ${slow.slice(0, 3).join(", ")}` : ""}.`);
      if (age >= 120) attention.push("The trading worker hasn't checked in for over 2 minutes — bots may be paused until it restarts.");
      if (bad.length) attention.push(`${bad.length} background job${bad.length === 1 ? "" : "s"} had problems: ${bad.slice(0, 3).map(([n]) => n).join(", ")}.`);
    }
  }

  if (attention.length) { out.push(`\n⚠️ Needs attention`); for (const a of attention) out.push(`• ${a}`); }
  out.push(`\nAsk for any part (e.g. “status of Auton and e-wallets”), another window (“summary for the last hour / 7 days”), or say “every 30 minutes give me a summary” for regular updates.`);
  return out.join("\n");
}
