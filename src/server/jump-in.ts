import "@/lib/server-only-shim";
import { one, q } from "./db";
import { HttpError } from "./errors";

/**
 * "Jump in": take what's working on paper (bots, Auton, Tomo/auto trading) and run the same strategies with real money.
 * Merod asks how much to invest, how many coins/stocks, % per loop and a safety stop; shows an editable plan; and only
 * goes live after a 2FA code, with the Real money switches on and a real account connected for each market. Paper
 * versions are paused (replaced) unless you keep them running.
 */
export type JumpItem = {
  key: string; kind: "bot" | "agent" | "auton" | "auto"; id: string | null; name: string; include: boolean;
  /** which real account it trades from (null = Merod picks the right one for its market) */ accountId?: string | null;
  /** replace = the original bot / AI switches to real money; copy = a real copy runs and the paper one keeps going */ mode?: "replace" | "copy";
  market: "crypto" | "stock" | "mixed"; paperPnl7d: number; sells7d: number; wins7d: number; /** $ sold over 7 days (for return per trade) */ soldUsd7d?: number;
  coinsNow: number; budgetUsd: number; perTradeUsd: number; coins: number; takeProfitPct: number | null; stopLossPct: number | null;
};
export type JumpPlan = { items: JumpItem[]; totalUsd: number; keepPaper: boolean };
export type Answers = { totalUsd?: number; coins?: number; topN?: number; takeProfitPct?: number; stopLossPct?: number; perTradeUsd?: number; keepPaper?: boolean };

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const TRIGGER = /\b(?:add|invest|put|give|allocate|spend)\b[^.]{0,30}\d[^.]{0,50}\btop\s*\d+\s*(?:bots?|ais?|strateg|bots?\/ais?)|\bjump(?:ing)? in\b|\breplace (?:my |the )?paper(?: money| trading)? with real|\b(?:switch|move|turn|convert) (?:my |the |all )?(?:paper |bots?|strateg\w+)[^.]{0,30}\bto real\b|\bgo (?:live|real)\b[^.]{0,40}\bsame\b|\breal money\b[^.]{0,30}\bsame (?:strateg|bots?|settings)/i;

/** Every paper strategy, with its last-7-day paper results (sold trades only). */
export async function paperStrategies(userId: string): Promise<JumpItem[]> {
  // One pass over the last 7 days of sells (grouped by bot / AI bot) instead of three lookups per bot — fast on busy accounts.
  const stats = new Map<string, { pnl: number; sells: number; wins: number; sold: number }>();
  for (const r of await q<any>(`SELECT source, source_ref, COALESCE(SUM(realized_pnl),0) AS pnl, COUNT(*)::int AS sells, COUNT(*) FILTER (WHERE realized_pnl > 0)::int AS wins,
        COALESCE(SUM(filled_quantity * avg_fill_price),0) AS sold
      FROM orders WHERE user_id=$1 AND side='sell' AND source IN ('bot','agent') AND status IN ('filled','partially_filled') AND updated_at > now() - interval '7 days'
      GROUP BY source, source_ref`, [userId])) stats.set(`${r.source}:${r.source_ref}`, { pnl: Number(r.pnl), sells: r.sells, wins: r.wins, sold: Number(r.sold) });
  const st = (kind: string, id: string) => stats.get(`${kind}:${id}`) ?? { pnl: 0, sells: 0, wins: 0, sold: 0 };
  const bots = (await q<any>(`SELECT b.id, b.name, b.params, b.asset_ids, b.strategy_id,
      (SELECT array_agg(DISTINCT a.asset_class) FROM assets a WHERE a.id = ANY(b.asset_ids)) AS classes
    FROM trading_bots b WHERE b.user_id=$1 AND b.is_paper AND b.status IN ('running','paused') ORDER BY b.created_at`, [userId])).map((b) => ({ ...b, ...st("bot", b.id) }));
  const items: JumpItem[] = bots.map((b) => {
    const cls: string[] = b.classes ?? [];
    const market = cls.length && cls.every((c) => c === "stock" || c === "etf") ? "stock" : cls.some((c) => c === "stock" || c === "etf") ? "mixed" : "crypto";
    const p = b.params ?? {};
    return { key: `bot:${b.id}`, kind: "bot", id: b.id, name: b.name, include: true, market, paperPnl7d: r2(Number(b.pnl)), sells7d: b.sells, wins7d: b.wins, soldUsd7d: r2(Number(b.sold ?? 0)),
      coinsNow: (b.asset_ids ?? []).length, budgetUsd: 0, perTradeUsd: Number(p.amount_usd ?? 0), coins: (b.asset_ids ?? []).length,
      takeProfitPct: p.take_profit_pct != null ? Number(p.take_profit_pct) : null, stopLossPct: Number(p.stop_loss_pct) > 0 ? Number(p.stop_loss_pct) : null };
  });
  // AI bots (agents) running on paper.
  const agentsRaw = await q<any>(`SELECT g.id, g.name, g.capital_usd, g.asset_ids
    FROM agents g LEFT JOIN trading_accounts t ON t.id=g.account_id
    WHERE g.user_id=$1 AND g.status IN ('running','paused','queued') AND (t.id IS NULL OR t.kind='paper' OR t.metadata->>'environment'='sandbox') ORDER BY g.created_at`, [userId]).catch(() => []);
  const agents = agentsRaw.map((g: any) => ({ ...g, ...st("agent", g.id) }));
  for (const g of agents) items.push({ key: `agent:${g.id}`, kind: "agent", id: g.id, name: `${g.name} (AI bot)`, include: true, market: "mixed", paperPnl7d: r2(Number(g.pnl)), sells7d: g.sells, wins7d: g.wins,
    coinsNow: (g.asset_ids ?? []).length, budgetUsd: 0, perTradeUsd: 0, coins: 0, takeProfitPct: null, stopLossPct: null, mode: "replace" });
  const au = await one<any>("SELECT active, real_money, max_capital_usd FROM auton_settings WHERE user_id=$1", [userId]).catch(() => null);
  if (au?.active && !au.real_money) {
    const s = await one<any>(`SELECT COALESCE(SUM(o.realized_pnl),0) AS pnl, COUNT(*)::int AS sells, COUNT(*) FILTER (WHERE o.realized_pnl > 0)::int AS wins FROM orders o
      WHERE o.user_id=$1 AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '7 days'
        AND o.source='bot' AND o.source_ref IN (SELECT ref_id FROM auton_assets WHERE user_id=$1 AND kind IN ('bot','managed_bot'))`, [userId]).catch(() => null);
    items.push({ key: "auton", kind: "auton", id: null, name: "Auton (autonomous trader)", include: true, market: "mixed", paperPnl7d: r2(Number(s?.pnl ?? 0)), sells7d: s?.sells ?? 0, wins7d: s?.wins ?? 0,
      coinsNow: 0, budgetUsd: Number(au.max_capital_usd ?? 0), perTradeUsd: 0, coins: 0, takeProfitPct: null, stopLossPct: null });
  }
  const at = await one<any>("SELECT t.enabled, t.trade_usd, t.take_profit_pct, t.stop_loss_pct, a.kind FROM auto_trading t LEFT JOIN trading_accounts a ON a.id=t.account_id WHERE t.user_id=$1", [userId]).catch(() => null);
  if (at?.enabled && (at.kind == null || at.kind === "paper")) {
    const s = await one<any>(`SELECT COALESCE(SUM(realized_pnl),0) AS pnl, COUNT(*)::int AS sells, COUNT(*) FILTER (WHERE realized_pnl > 0)::int AS wins FROM orders
      WHERE user_id=$1 AND source='auto' AND side='sell' AND status IN ('filled','partially_filled') AND updated_at > now() - interval '7 days'`, [userId]);
    items.push({ key: "auto", kind: "auto", id: null, name: "Tomo / auto trading", include: true, market: "mixed", paperPnl7d: r2(Number(s?.pnl ?? 0)), sells7d: s?.sells ?? 0, wins7d: s?.wins ?? 0,
      coinsNow: 0, budgetUsd: 0, perTradeUsd: Number(at.trade_usd ?? 100), coins: 0, takeProfitPct: at.take_profit_pct != null ? Number(at.take_profit_pct) : null, stopLossPct: at.stop_loss_pct != null ? Number(at.stop_loss_pct) : null });
  }
  // Most profitable first, least effective last.
  return items.sort((a, b) => b.paperPnl7d - a.paperPnl7d || (b.sells7d ? b.wins7d / b.sells7d : -1) - (a.sells7d ? a.wins7d / a.sells7d : -1));
}

/** What real money needs, and what's missing (each with how to fix it). */
export async function readiness(userId: string) {
  const { getFlags } = await import("./flags");
  const { EXCHANGE_IDS } = await import("./providers/exchanges");
  const f: any = await getFlags();
  const u = await one<any>("SELECT totp_enabled, (role = 'super_admin' AND real_money_no_code AND totp_enabled) AS no_code FROM users WHERE id=$1", [userId]);
  const accts = await q<any>("SELECT id, label, kind, provider_id, network, metadata FROM trading_accounts WHERE user_id=$1 AND kind <> 'paper' AND status='active' ORDER BY created_at", [userId]);
  const real = accts.filter((a) => a.metadata?.environment !== "sandbox" && !a.metadata?.watch_only); // watch-only wallets can't trade
  const stockAcct = real.find((a) => a.kind === "brokerage" && !EXCHANGE_IDS.has(a.provider_id)) ?? null;
  const cryptoAcct = real.find((a) => a.kind === "brokerage" && EXCHANGE_IDS.has(a.provider_id)) ?? real.find((a) => a.kind === "wallet") ?? null;
  const blockers: { key: string; text: string; fix: string; href: string }[] = [];
  if (!u?.totp_enabled) blockers.push({ key: "2fa", text: "2FA isn't set up", fix: "Turn on 2FA in Settings → Security", href: "/settings" });
  if (!f.automated_real_money) blockers.push({ key: "auto_real", text: "Real-money bots are switched off", fix: "Turn on automated real-money trading (Real money switch, needs 2FA)", href: "/admin" });
  return {
    twoFactor: !!u?.totp_enabled, /** owner's account: real money without typing a code */ noCode: !!u?.no_code, automatedRealMoney: !!f.automated_real_money, liveCrypto: !!f.live_crypto_trading, liveStocks: !!f.live_brokerage_trading,
    stockAccount: stockAcct ? { id: stockAcct.id as string, label: stockAcct.label as string, market: "stock" as const } : null, cryptoAccount: cryptoAcct ? { id: cryptoAcct.id as string, label: cryptoAcct.label as string, market: "crypto" as const } : null,
    /** every real account you can pick, and which market it's for */
    accounts: real.map((a) => ({ id: a.id, label: a.label, market: (a.kind === "brokerage" && !EXCHANGE_IDS.has(a.provider_id) ? "stock" : "crypto") as "stock" | "crypto" })),
    blockers,
    marketBlock: (m: JumpItem["market"]): string | null => {
      const needStock = m !== "crypto", needCrypto = m !== "stock";
      if (needStock && !f.live_brokerage_trading) return "Real stock trading is switched off (Real money switch)";
      if (needCrypto && !f.live_crypto_trading) return "Real crypto trading is switched off (Real money switch)";
      if (needStock && !stockAcct) return "No real stock account connected (Wallet & Funding → connect your broker)";
      if (needCrypto && !cryptoAcct) return "No real crypto account connected (connect an exchange or wallet)";
      return null;
    },
  };
}

/** Read answers out of a message: "$500 total, 5 coins, 2% per loop, stop loss 4%, top 3 bots, keep paper running". */
export function parseAnswers(raw: string): Answers {
  const t = raw.toLowerCase().replace(/,(?=\d{3}\b)/g, "");
  const a: Answers = {};
  const num = (s: string) => { const m = s.match(/(\d+(?:\.\d+)?)\s*(k|m)?/); return m ? Number(m[1]) * (m[2] === "k" ? 1e3 : m[2] === "m" ? 1e6 : 1) : NaN; };
  const per = t.match(/\$\s?(\d+(?:\.\d+)?k?)\s*(?:per|a|each|every)\s*(?:trade|buy|order|loop)|(?:per|each) (?:trade|buy|order)[^\d$]{0,12}\$?\s?(\d+(?:\.\d+)?k?)/);
  if (per) a.perTradeUsd = num(per[1] ?? per[2]);
  const each = t.match(/\$\s?(\d+(?:\.\d+)?)\s*each|(\d+(?:\.\d+)?)\s*\$\s*each|(\d+(?:\.\d+)?)\s*(?:dollars?|usd)\s*each/);
  if (each && a.perTradeUsd == null) a.perTradeUsd = Number(each[1] ?? each[2] ?? each[3]);
  const totalWords = t.match(/(\d+(?:\.\d+)?)\s*\$\s*(?:invested\s*)?(?:in )?total|total(?: of)?\s*\$?\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*\$\s*invested/);
  if (totalWords) a.totalUsd = Number(totalWords[1] ?? totalWords[2] ?? totalWords[3]);
  const total = t.match(/(?:invest|put in|use|total|budget|with|of)\s*(?:a total of\s*)?\$?\s?(\d+(?:\.\d+)?\s*[km]?)\b(?!\s*%)(?!\s*(?:coins?|stocks?|bots?))/) ?? t.match(/\$\s?(\d+(?:\.\d+)?\s*[km]?)\b(?!\s*(?:per|a|each|every)\s*(?:trade|buy|order|loop))/);
  if (total && a.totalUsd == null) { const v = num(total[1]); if (v > 0 && v !== a.perTradeUsd) a.totalUsd = v; }
  const coins = t.match(/(\d+)\s*(?:coins?|stocks?|tokens?|assets?|tickers?)/); if (coins) a.coins = Number(coins[1]);
  const top = t.match(/\btop\s*(\d+)\s*(?:bots?|strateg\w*)?/) ; if (top && !/coins?|stocks?/.test(t.slice(top.index!, top.index! + 20))) a.topN = Number(top[1]);
  if (/\ball (?:of them|bots|strateg\w*|of my)\b|\bevery(?:thing| bot| strateg)/.test(t)) a.topN = undefined;
  const tp = t.match(/(\d+(?:\.\d+)?)\s*%\s*(?:per|a|each)\s*(?:loop|cycle|trade|flip)|(?:take.?profit|sell at|sell when up|target|per loop)[^\d]{0,12}(\d+(?:\.\d+)?)\s*%/);
  if (tp) a.takeProfitPct = Number(tp[1] ?? tp[2]);
  const sl = t.match(/stop.?loss[^\d]{0,12}(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*stop/); if (sl) a.stopLossPct = Number(sl[1] ?? sl[2]);
  // "$1 each to the top 10" with no total: total = $1 × 10.
  if (a.totalUsd == null && a.perTradeUsd != null && a.topN) a.totalUsd = a.perTradeUsd * a.topN;
  if (/\bkeep (?:the )?paper|\bpaper (?:too|as well)|\balongside\b|\bboth\b/.test(t)) a.keepPaper = true;
  if (/\breplace\b|\bstop (?:the )?paper|\bonly real\b/.test(t)) a.keepPaper = a.keepPaper ?? false;
  return a;
}

/** Turn answers into an editable plan: which strategies, how much each, $ per trade, coins, % per loop, stop. */
export function buildPlan(items: JumpItem[], ans: Answers): JumpPlan {
  let chosen = items.map((i) => ({ ...i }));
  if (ans.topN && ans.topN < chosen.length) {
    const ranked = [...chosen].sort((x, y) => y.paperPnl7d - x.paperPnl7d);
    const keep = new Set(ranked.slice(0, ans.topN).map((i) => i.key));
    chosen = chosen.map((i) => ({ ...i, include: keep.has(i.key) }));
  }
  const inc = chosen.filter((i) => i.include);
  const total = ans.totalUsd ?? 0;
  const each = inc.length ? total / inc.length : 0;
  for (const i of chosen) {
    if (!i.include) continue;
    i.budgetUsd = r2(each);
    if (i.kind === "bot") {
      i.coins = Math.max(1, Math.min(i.coinsNow || 1, ans.coins ?? i.coinsNow ?? 1));
      i.perTradeUsd = r2(ans.perTradeUsd ?? Math.max(1, each / i.coins));
    } else if (i.kind === "auto") i.perTradeUsd = r2(ans.perTradeUsd ?? Math.max(1, Math.min(i.perTradeUsd || each / 5, each / 5)));
    if (ans.takeProfitPct) i.takeProfitPct = ans.takeProfitPct;
    if (ans.stopLossPct) i.stopLossPct = ans.stopLossPct;
    else if (i.stopLossPct == null && i.kind !== "auton") i.stopLossPct = 5; // real money gets a safety stop unless you say otherwise
  }
  for (const i of chosen) i.mode = i.kind === "bot" ? (ans.keepPaper ? "copy" : (i.mode ?? "replace")) : "replace";
  return { items: chosen, totalUsd: total, keepPaper: ans.keepPaper ?? false };
}

/**
 * Prediction from past trading: each strategy's return per sold trade (profit ÷ dollars sold) × your $ per trade ×
 * how often it sold per day. "Cautious" halves it (real fills are worse than paper, especially on small coins);
 * "bad day" assumes every trade hits its stop-loss. A guide from history, never a promise.
 */
export function forecast(i: JumpItem) {
  if (!i.include || !(i.sells7d > 0)) return null;
  const perDay = i.sells7d / 7;
  const sold = Number(i.soldUsd7d ?? 0);
  const ret = sold > 0 ? i.paperPnl7d / sold : 0;
  const per = i.kind === "auton" ? Math.max(1, i.budgetUsd / 5) : i.perTradeUsd;
  const day = ret * per * perDay;
  const sl = (i.stopLossPct ?? 10) / 100;
  return { perDay: r2(perDay), retPct: r2(ret * 100), day: r2(day), cautious: r2(day * 0.5), bad: r2(-perDay * per * sl), winRate: Math.round((i.wins7d / i.sells7d) * 100) };
}
async function realRecord(userId: string) {
  return one<any>(`SELECT COUNT(*)::int AS sells, COUNT(*) FILTER (WHERE realized_pnl > 0)::int AS wins, COALESCE(SUM(realized_pnl),0) AS pnl FROM orders
    WHERE user_id=$1 AND side='sell' AND NOT is_paper AND status IN ('filled','partially_filled') AND updated_at > now() - interval '30 days'`, [userId]).catch(() => null);
}

/** Chat: start a Jump in, or read the answers to its questions. */
export async function jumpInCommand(userId: string, text: string, conversationId?: string): Promise<{ message: string; plan?: JumpPlan; sessionId?: string } | null> {
  const triggered = TRIGGER.test(text);
  let sess = conversationId ? await one<any>(`SELECT * FROM jump_in_sessions WHERE user_id=$1 AND conversation_id=$2 AND status IN ('asking','planned') AND updated_at > now() - interval '2 hours' ORDER BY created_at DESC LIMIT 1`, [userId, conversationId]) : null;
  const ans = parseAnswers(text);
  const answered = ans.totalUsd != null || ans.perTradeUsd != null || ans.coins != null || ans.takeProfitPct != null;
  if (!triggered && !(sess && answered)) return null;
  if (/\b(cancel|never ?mind|stop jump)/i.test(text) && sess) { await q("UPDATE jump_in_sessions SET status='cancelled' WHERE id=$1", [sess.id]); return { message: "Jump in cancelled. Everything stays on paper." }; }
  if (!sess || triggered) sess = await one<any>("INSERT INTO jump_in_sessions (user_id, conversation_id) VALUES ($1,$2) RETURNING *", [userId, conversationId ?? null]);
  const merged: Answers = { ...(sess.answers ?? {}), ...Object.fromEntries(Object.entries(ans).filter(([, v]) => v !== undefined)) };
  await q("UPDATE jump_in_sessions SET answers=$2, updated_at=now() WHERE id=$1", [sess.id, JSON.stringify(merged)]);
  const items = await paperStrategies(userId);
  if (!items.length) return { message: "There's nothing running on paper to copy yet. Start a bot, Auton or auto trading on paper first, then say “jump in”." };
  const rd = await readiness(userId);
  const list = items.map((i) => `• ${i.name}: ${i.sells7d ? `${i.paperPnl7d >= 0 ? "+" : "−"}${money(Math.abs(i.paperPnl7d))} over 7 days from ${i.sells7d} sold trade${i.sells7d === 1 ? "" : "s"} (${i.wins7d} won)` : "no sold trades in 7 days yet"}${i.kind === "bot" ? ` · ${i.coinsNow} coin${i.coinsNow === 1 ? "" : "s"}` : ""}`).join("\n");
  if (merged.totalUsd == null) {
    return {
      sessionId: sess.id,
      message: [
        `🚀 **Jump in: run your paper strategies with real money.** Here's what's on paper now (profit made = sold trades only):`,
        list,
        ``,
        `Before I set it up, tell me:`,
        `1. **How much real money** do you want to invest in total? (e.g. $500)`,
        `2. **How many coins/stocks** per bot? (e.g. 5 — or “same”)`,
        `3. **What % per loop** should each sell at? (e.g. 2% per loop — or “same”)`,
        `4. **Stop-loss** to cap a bad coin? (e.g. stop loss 5% — I'll use 5% if you don't say)`,
        `5. **All strategies, or only the top few** by paper profit? (e.g. top 3)`,
        `6. **Replace paper, or keep paper running too?**`,
        ``,
        `Answer in one message, e.g. “$500, 5 coins, 2% per loop, stop loss 4%, top 3, replace paper”.`,
        rd.blockers.length || items.some((i) => rd.marketBlock(i.market)) ? `\n⚠️ Before it can go live: ${[...rd.blockers.map((b) => b.text), ...new Set(items.map((i) => rd.marketBlock(i.market)).filter(Boolean) as string[])].join("; ")}. I'll show how to fix each one with the plan.` : "",
      ].join("\n"),
    };
  }
  const plan = buildPlan(items, merged);
  await q("UPDATE jump_in_sessions SET status='planned', updated_at=now() WHERE id=$1", [sess.id]);
  const inc = plan.items.filter((i) => i.include);
  const fc = inc.map((i) => ({ i, f: forecast(i) }));
  const tot = fc.reduce((a, x) => ({ day: a.day + (x.f?.day ?? 0), cautious: a.cautious + (x.f?.cautious ?? 0), bad: a.bad + (x.f?.bad ?? 0) }), { day: 0, cautious: 0, bad: 0 });
  const real = await realRecord(userId);
  const sign = (n: number) => `${n >= 0 ? "+" : "−"}${money(Math.abs(n))}`;
  return {
    sessionId: sess.id, plan,
    message: [
      `🚀 **Your plan: ${money(plan.totalUsd)} of real money in ${inc.length} strateg${inc.length === 1 ? "y" : "ies"}.**`,
      ...fc.map(({ i, f }) => `• **${i.name}** — ${money(i.budgetUsd)}${i.kind === "bot" ? `, ${money(i.perTradeUsd)} a trade on ${i.coins} coin${i.coins === 1 ? "" : "s"}` : i.kind === "auto" ? `, ${money(i.perTradeUsd)} a trade` : ""}${i.takeProfitPct ? `, sells at +${i.takeProfitPct}%` : ""}${i.stopLossPct ? `, safety stop −${i.stopLossPct}%` : ""}.` +
        (f ? ` On paper it won ${f.winRate}% of ${i.sells7d} trades (${f.retPct >= 0 ? "+" : ""}${f.retPct}% a trade) → about **${sign(f.cautious)} to ${sign(f.day)} a day** with this money.` : " No sold trades yet, so no prediction.")),
      ``,
      `📈 **Prediction (from your past trading):**`,
      `• Likely: **${sign(tot.cautious)} to ${sign(tot.day)} a day** · about ${sign(tot.cautious * 7)} to ${sign(tot.day * 7)} a week · ${sign(tot.cautious * 30)} to ${sign(tot.day * 30)} a month.`,
      `• Bad day: about **${sign(tot.bad)}** if every trade hits its safety stop.`,
      real?.sells ? `• Your real-money record (30 days): ${real.wins}/${real.sells} trades won, ${sign(Number(real.pnl))}.` : `• You have no real-money trades yet, so this is based on paper only. Paper prices on small coins are often better than real ones — expect the lower end.`,
      `This is an estimate from history, not a promise.`,
      ``,
      plan.keepPaper ? `Bots get a real copy; the paper versions keep running.` : `The original bots and AI switch to real money. Pick "copy" on a bot to keep its paper version too.`,
      rd.noCode ? `Change anything below, then press Jump in to go live.` : `Change anything below, then enter your 2FA code to go live.`,
    ].join("\n"),
  };
}

/** Go live: create the real copies (after 2FA), switch Auton / auto trading to real, pause paper versions unless kept. */
export async function executeJumpIn(userId: string, plan: JumpPlan, code: string | undefined) {
  const { realMoneyStepUp } = await import("./auth");
  if (!(await realMoneyStepUp(userId, code))) throw new HttpError(401, "Enter the 6-digit code from your authenticator app to use real money.");
  const rd = await readiness(userId);
  if (rd.blockers.length) throw new HttpError(400, `Can't go live yet: ${rd.blockers.map((b) => `${b.text} (${b.fix})`).join("; ")}`);
  const { createBot, BotConfigSchema } = await import("./bots/service");
  const done: string[] = [], skipped: string[] = [];
  const accountFor = (i: JumpItem) => {
    if (i.accountId) return rd.accounts.find((a) => a.id === i.accountId) ?? null; // only your own real accounts
    return i.market === "stock" ? rd.stockAccount : i.market === "crypto" ? rd.cryptoAccount : (rd.cryptoAccount ?? rd.stockAccount);
  };
  for (const i of plan.items.filter((x) => x.include && x.budgetUsd > 0)) {
    const acct = accountFor(i);
    if (i.accountId && !acct) { skipped.push(`${i.name}: that account isn't one of your real accounts`); continue; }
    const block = i.accountId ? (acct!.market === "stock" ? (rd.liveStocks ? null : "Real stock trading is switched off (Real money switch)") : (rd.liveCrypto ? null : "Real crypto trading is switched off (Real money switch)")) : rd.marketBlock(i.market);
    if (block) { skipped.push(`${i.name}: ${block}`); continue; }
    if (i.kind === "bot" && i.id) {
      const b = await one<any>("SELECT * FROM trading_bots WHERE id=$1 AND user_id=$2", [i.id, userId]);
      if (!b) { skipped.push(`${i.name}: not found`); continue; }
      const params = { ...(b.params ?? {}), amount_usd: i.perTradeUsd, ...(i.takeProfitPct ? { take_profit_pct: i.takeProfitPct } : {}), ...(i.stopLossPct ? { stop_loss_pct: i.stopLossPct } : {}) };
      const assets = (b.asset_ids ?? []).slice(0, Math.max(1, i.coins));
      const maxPos = Math.max(i.perTradeUsd, Math.min(i.budgetUsd, i.perTradeUsd * 2));
      if ((i.mode ?? (plan.keepPaper ? "copy" : "replace")) === "replace") {
        // The original bot itself switches to real money (same name, same history), on the account you picked.
        await q(`UPDATE trading_bots SET account_id=$3, is_paper=false, params=$4, asset_ids=$5, max_position_usd=$6, jumped_from=id, state='{}'::jsonb, updated_at=now() WHERE id=$1 AND user_id=$2`,
          [b.id, userId, acct!.id, JSON.stringify(params), assets, maxPos]);
        await q("INSERT INTO bot_activity_logs (bot_id, level, message) VALUES ($1,'control',$2)", [b.id, `Jump in: switched from paper to REAL money on ${acct!.label} — ${money(i.perTradeUsd)} per trade, ${assets.length} coin(s), budget ${money(i.budgetUsd)}`]);
        if (b.status !== "running") { const { setBotStatus } = await import("./bots/runner"); await setBotStatus(userId, b.id, "start", "user").catch(() => {}); }
        done.push(`${b.name} now trades REAL money on ${acct!.label}: ${money(i.perTradeUsd)} per trade on ${assets.length} coin(s), budget ${money(i.budgetUsd)}`);
      } else {
        const real = await createBot(userId, BotConfigSchema.parse({
          minLiquidityUsd: Number(b.min_liquidity_usd ?? 0), maxSlippageBps: Number(b.max_slippage_bps ?? 100), maxPriceDeviationPct: Number(b.max_price_deviation_pct ?? 5), allowRisky: b.allow_risky ?? undefined,
          name: `${b.name} · REAL`.slice(0, 80), description: `Real-money copy of ${b.name} (Jump in)`, strategyId: b.strategy_id, params, assetIds: assets,
          markets: b.markets ?? [], accountId: acct!.id, isPaper: false, maxPositionUsd: maxPos, schedule: b.schedule ?? "every_1m",
          approvalRequired: false, start: true, createdFromPrompt: "Jump in",
        }), "user");
        await q("UPDATE trading_bots SET jumped_from=$2 WHERE id=$1", [real.id, b.id]);
        done.push(`${real.name} (copy, paper keeps running) on ${acct!.label}: ${money(i.perTradeUsd)} per trade on ${assets.length} coin(s), budget ${money(i.budgetUsd)}`);
      }
    } else if (i.kind === "agent" && i.id) {
      const g = await one<any>("UPDATE agents SET account_id=$3, capital_usd=$4, updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING name", [i.id, userId, acct!.id, i.budgetUsd]).catch(() => null);
      if (!g) { skipped.push(`${i.name}: not found`); continue; }
      done.push(`AI bot ${g.name} now trades REAL money on ${acct!.label} with ${money(i.budgetUsd)} capital`);
    } else if (i.kind === "auton") {
      const { setAuton } = await import("./auton/engine");
      await setAuton(userId, { realMoney: true, maxCapitalUsd: i.budgetUsd, active: true });
      done.push(`Auton now trades real money, up to ${money(i.budgetUsd)}`);
    } else if (i.kind === "auto") {
      const { saveSettings } = await import("./auto/engine");
      await saveSettings(userId, { enabled: true, accountId: acct?.id ?? null, tradeUsd: i.perTradeUsd, maxDailyUsd: i.budgetUsd, ...(i.takeProfitPct ? { takeProfitPct: i.takeProfitPct } : {}), ...(i.stopLossPct ? { stopLossPct: i.stopLossPct } : {}) });
      done.push(`Tomo / auto trading now uses ${acct?.label ?? "your real account"}: ${money(i.perTradeUsd)} per trade, up to ${money(i.budgetUsd)} a day`);
    }
  }
  await q("UPDATE jump_in_sessions SET status='done', result=$2, updated_at=now() WHERE user_id=$1 AND status IN ('asking','planned')", [userId, JSON.stringify({ done, skipped })]);
  const { audit } = await import("./audit").catch(() => ({ audit: null as any }));
  await audit?.({ actorType: "user", actorId: userId, userId, action: "jump_in.execute", data: { done, skipped, total: plan.totalUsd, keepPaper: plan.keepPaper } }).catch(() => {});
  return { done, skipped };
}
