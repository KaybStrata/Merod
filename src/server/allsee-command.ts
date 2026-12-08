import "@/lib/server-only-shim";
import { one, q } from "./db";
import { getAllSee, setAllSee, allSeeView, buyNow, setTargetPct, setTargetPrice, runAllSee, sellTradesNow, SIGNAL_LABEL, I } from "./allsee";

/**
 * AllSee's own prompt box. Customizes everything AllSee does, in plain words:
 *   switches   – "turn on/off", "top 20 on/off", "watch only" / "auto buy", "loop on/off", "only stocks/coins/both"
 *   amounts    – "$100 each", "budget $5000", "max 20 at once", "min score 1.5"
 *   selling    – "sell at 3%", "sell at $5 profit", "stop loss 4%" / "no stop loss",
 *                "sell SOL at 2%", "sell SOL at $150", "sell everything at 2%", "sell SOL now", "sell all now"
 *   buying     – "buy SOL", "buy $250 of BONK"
 *   top 20     – "top 20 every 2 hours", "top 20 $50 each", "top 20 sell at 0.5%"
 *   scheduling – "scan every 5 min", and timed actions: "every day at 9:30am turn on", "at 4pm turn off",
 *                "every 4 hours buy SOL $50" (saved as schedules you can see / edit in Schedules)
 *   questions  – "how is AllSee doing?", "what do you see?", "what did you learn?", "show my holdings"
 * Switching to REAL money is never done from text: it's the Money button (it asks you to confirm).
 */
const num = (s: string) => Number(String(s).replace(/,/g, ""));
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function findOpen(userId: string, sym: string) {
  return q<any>(`SELECT t.id, t.symbol FROM allsee_trades t WHERE t.user_id=$1 AND t.instance=${I()} AND t.status='open' AND upper(t.symbol)=upper($2)`, [userId, sym]);
}
async function assetBySymbol(sym: string) {
  return one<any>(`SELECT id, symbol FROM assets WHERE upper(symbol)=upper($1) AND last_price > 0 AND NOT ('demo_data'=ANY(risk_flags)) ORDER BY volume_24h DESC NULLS LAST LIMIT 1`, [sym]);
}

export async function allSeeCommand(userId: string, raw: string): Promise<string> {
  const text = raw.trim().replace(/^allsee(?:#\d+)?[:,]?\s*/i, "");
  const t = text.toLowerCase();
  if (!t) return help();

  // E-wallets: "create an e-wallet called Savings", "send 20% of profits to Savings" (AllSee's profits), "show my e-wallets", "move $100 to Savings", "how much profit can I take?", "take my profit to Savings".
  {
    const { ewalletCommand } = await import("./ewallet-prompt");
    const r = await ewalletCommand(userId, text, { allsee: true });
    if (r) return r;
  }

  // Scheduling a timed action ("every day at 9:30am turn on", "at 4pm turn off", "every 4 hours buy SOL $50").
  if (/^(every|at|on|daily|weekdays?|tomorrow|tonight|in \d)\b/.test(t) && !/^every\s+\d+\s*(s|sec|min|m|h|hours?|hr)\b.*\bscan\b/.test(t) && !/^(scan|check)/.test(t)) {
    const { parseSchedule, createSchedule, describe } = await import("./schedules");
    const tz = (await one<any>("SELECT timezone FROM user_profiles WHERE user_id=$1", [userId]).catch(() => null))?.timezone ?? "UTC";
    const ps = parseSchedule(text, tz);
    if (ps && ps.prompt.trim()) {
      const inner = ps.prompt.trim().replace(/^allsee[:,]?\s*/i, "");
      await createSchedule(userId, `allsee${I() > 1 ? `#${I()}` : ""}: ${inner}`, ps.spec);
      return `Scheduled: ${describe(ps.spec)}, AllSee will “${inner}”. See or change it in Schedules (prompt box → Skills → Schedules).`;
    }
  }

  const changes: Record<string, any> = {};
  const done: string[] = [];
  const s = await getAllSee(userId);

  // Questions.
  if (/\b(how (is|are|did)|doing|status|performance|profit|p&l|pnl|results?)\b/.test(t) && !/\b(sell|set|at)\b/.test(t)) return statusText(userId);
  if (/\bwhat (do you|does it|are you) (see|watching)\b|\bwatch ?list\b|\bcandidates?\b|\bsees?\b/.test(t)) return seesText(s);
  if (/\b(learn|learned|weights?|signals?)\b/.test(t) && /\b(what|show|how)\b/.test(t)) return learnedText(userId);
  if (/\b(holdings?|holding|positions?|open trades?)\b/.test(t) && /\b(show|what|list|my)\b/.test(t)) return holdingsText(userId);

  // Real money: only the button.
  if (/\breal money\b|\buse real\b|\blive money\b/.test(t)) return "Switching AllSee to REAL money is done with the Money → Real button above (it asks you to confirm, and the Real money switch + 2FA apply). Paper is unchanged.";

  // AllSee-only skills / points / rules: "skill: …", "point: focus on …", "rule: never buy BONK", "create a skill …".
  if (/^(?:please\s+)?(?:(?:create|add|make|new|save|teach|set)\s+(?:me\s+)?(?:a\s+|an\s+|the\s+)?(?:new\s+)?)?(?:allsee\s+)?(?:skill|point|rule)\b/i.test(raw.trim())) {
    const { skillCommand } = await import("./skills");
    const r = await skillCommand(userId, raw.trim().replace(/\ballsee\s+(skill|point|rule)\b/i, "$1"), "UTC", "allsee");
    if (r) return r;
  }
  // "Sell everything (including losses)", "sell all including holdings", "liquidate".
  if (/^(sell|close)\s+(everything|all)\s+(now\s+)?(incl(uding)?|even|with|at)\s+(a\s+)?(loss(es)?|holdings?|losers?|everything)\b|^liquidate\b|^sell\s+everything\s+incl/i.test(t)) return sellEverything(userId);
  // Sell only the holdings that are in profit right now: "sell all profitable", "sell profits", "sell winners".
  if (/^sell\s+(?:all\s+)?(?:the\s+|my\s+)?(?:profitable|profits?|winners|in[- ]profit|green)(?:\s+(?:ones|holdings|trades|positions))?(?:\s+now)?$/.test(t)) {
    const rows = await q<any>(
      `SELECT t.id, t.symbol, (a.last_price - t.entry_px) * t.qty AS gain FROM allsee_trades t JOIN assets a ON a.id=t.asset_id
        WHERE t.user_id=$1 AND t.instance=${I()} AND t.status='open' AND t.entry_px > 0 AND t.qty > 0 AND a.last_price > t.entry_px`, [userId]);
    if (!rows.length) return "None of AllSee's holdings are in profit right now, so nothing was sold.";
    const { sold, notSold } = await sellTradesNow(userId, rows.map((r: any) => Number(r.id)), "Sell all profitable");
    return sellSummary(sold, notSold, "Holdings at a loss stay open.");
  }
  // Sell now.
  const sellNow = t.match(/^sell\s+(all|everything|[a-z0-9$]{2,12})\s+(now|immediately|right now)\b/) ?? t.match(/^sell\s+(all|everything)$/);
  if (sellNow) {
    const all = /^(all|everything)$/.test(sellNow[1]);
    const rows = all ? await q<any>(`SELECT id, symbol FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open'`, [userId]) : await findOpen(userId, sellNow[1].replace(/^\$/, ""));
    if (!rows.length) return all ? "AllSee has no open holdings." : `AllSee isn't holding ${sellNow[1].toUpperCase()}.`;
    // Sell right now; anything the profit-only rule holds back gets a +0.0001% target so it sells as soon as it's in profit.
    const { sold, notSold } = await sellTradesNow(userId, rows.map((r: any) => Number(r.id)), "You said sell now");
    for (const r of rows) if (!sold.some((x) => x.symbol === r.symbol)) await setTargetPct(userId, r.id, 0.0001);
    return sellSummary(sold, notSold, notSold.length ? "The rest sell as soon as they're in profit." : "");
  }
  // Per-holding targets: "sell SOL at 2%", "sell SOL at $150", "sell everything at 2%".
  const perPct = t.match(/^sell\s+(all|everything|[a-z0-9$]{2,12})\s+(?:at|when(?: it's)? up)\s+\+?(\d+(?:\.\d+)?)\s*%/);
  if (perPct && !/^(at|profit)$/.test(perPct[1])) {
    const all = /^(all|everything)$/.test(perPct[1]);
    const rows = all ? await q<any>(`SELECT id, symbol FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open'`, [userId]) : await findOpen(userId, perPct[1].replace(/^\$/, ""));
    if (!rows.length) return all ? "AllSee has no open holdings to set." : `AllSee isn't holding ${perPct[1].toUpperCase()}. (To change the take-profit for all future trades, say “sell at ${perPct[2]}%”.)`;
    for (const r of rows) await setTargetPct(userId, r.id, num(perPct[2]));
    return `${all ? `All ${rows.length} holdings` : rows[0].symbol} sell at +${perPct[2]}%.`;
  }
  const perPrice = t.match(/^sell\s+([a-z0-9$]{2,12})\s+(?:at|when(?: it (?:hits|reaches))?)\s+\$\s?(\d+(?:\.\d+)?)(?!\s*profit)/);
  if (perPrice && !/^(at|all|everything)$/.test(perPrice[1])) {
    const rows = await findOpen(userId, perPrice[1].replace(/^\$/, ""));
    if (!rows.length) return `AllSee isn't holding ${perPrice[1].toUpperCase()}.`;
    for (const r of rows) await setTargetPrice(userId, r.id, num(perPrice[2]));
    return `${rows[0].symbol} sells when it reaches $${perPrice[2]}.`;
  }
  // Buy now: "buy SOL", "buy $250 of BONK", "buy BONK $250".
  const buy = t.match(/^buy\s+(?:\$\s?(\d[\d,]*(?:\.\d+)?)\s+(?:of\s+)?)?([a-z0-9]{2,12})(?:\s+\$\s?(\d[\d,]*(?:\.\d+)?))?$/);
  if (buy && !/^(top|the|every|all)$/.test(buy[2])) {
    const a = await assetBySymbol(buy[2]);
    if (!a) return `Couldn't find ${buy[2].toUpperCase()} with a live price.`;
    const amt = buy[1] ?? buy[3];
    if (amt) await setAllSee(userId, { tradeUsd: num(amt) });
    const line = await buyNow(userId, a.id);
    if (amt) await setAllSee(userId, { tradeUsd: Number(s.trade_usd) }); // a one-off amount doesn't change "each buy"
    return line;
  }

  // Switches.
  const top20Words = /\b(top ?20|top twenty)\b|\btop\s*\d+\s*(loop|(meme\s*)?coins?|stocks?)\b|\b20 total\b|\btop\s*10\b[^.]*\b(stocks?\b[^.]*\b(coins?|crypto|meme)|(coins?|crypto|meme)\b[^.]*\bstocks?)\b/.test(t);
  if (top20Words) {
    // How many: "top 5 coins", "top 15 stocks", "top 8 coins and 4 stocks", "top 10 stocks and coins" (10 of each).
    const nc = t.match(/\b(\d+)\s*(?:solana\s*)?(?:meme\s*)?(?:coins?|crypto|memes?)\b/), ns = t.match(/\b(\d+)\s*stocks?\b/);
    const both = t.match(/\btop\s*(\d+)\s*(?:stocks?\s*(?:and|&|\+)\s*(?:coins?|crypto|memes?)|(?:coins?|crypto|memes?)\s*(?:and|&|\+)\s*stocks?)\b/);
    if (both) { changes.topCoins = changes.topStocks = Math.min(50, num(both[1])); done.push(`Top loop picks ${both[1]} meme coins + ${both[1]} stocks`); }
    else {
      if (nc && num(nc[1]) <= 50) { changes.topCoins = num(nc[1]); done.push(`Top loop picks ${nc[1]} meme coins`); }
      if (ns && num(ns[1]) <= 50) { changes.topStocks = num(ns[1]); done.push(`Top loop picks ${ns[1]} stocks`); }
    }
    // "buy the top 10 stocks and coins … sell each at .02% … loop" = switch the Top 20 loop on with those settings.
    if (/\b(buy|purchase|trade)\b/.test(t) && !/\b(off|stop|disable|pause)\b/.test(t)) changes.top20Active = true;
    if ((/\b(on|start|enable|turn on)\b/.test(t) || changes.top20Active) && !/\boff\b/.test(t)) { changes.top20Active = true; done.push("Top 20 loop on (top 10 Solana meme coins + top 10 stocks)"); }
    if (/\b(off|stop|disable|turn off|pause)\b/.test(t)) { changes.top20Active = false; done.push("Top 20 loop off"); }
    const ev = t.match(/every\s+(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|h|hr|hrs|hours?|m|min|mins|minutes?|d|days?)\b/);
    if (ev) { const n = num(ev[1]), u = ev[2]; const h = /^s/.test(u) ? Math.max(15, n) / 3600 : /^m/.test(u) ? n / 60 : /^d/.test(u) ? n * 24 : n; changes.top20EveryHours = h; done.push(`Top 20 refreshes every ${/^s/.test(u) ? `${Math.max(15, n)} sec` : `${ev[1]} ${/^m/.test(u) ? "min" : /^d/.test(u) ? "days" : "h"}`}`); }
    const each = t.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:each|per)/) ?? t.match(/(\d[\d,]*(?:\.\d+)?)\s?\$\s*(?:each|per)/);
    if (each) { changes.top20Usd = num(each[1]); done.push(`Top 20 buys $${each[1]} each`); }
    const tp = t.match(/sell(?:s|ing)?\s+(?:each(?:\s+one)?\s+|them\s+|all\s+)?(?:at|when(?: up)?)\s+\+?(\d*\.?\d+)\s*%/);
    if (tp) { changes.top20TpPct = num(tp[1]); done.push(`Top 20 sells at +${tp[1]}%`); }
  } else {
    if (/^(turn on|start|enable|on|go|run|activate)\b|\b(turn|switch) (allsee )?on\b/.test(t)) { changes.active = true; done.push("AllSee on"); }
    if (/^(turn off|stop|disable|off|pause|deactivate)\b|\b(turn|switch) (allsee )?off\b/.test(t) && !/\bloop\b/.test(t) && !/stop[- ]?loss/.test(t)) { changes.active = false; done.push("AllSee off"); }
    if (/\bwatch( only)?\b|\bdon'?t buy\b|\bstop buying\b|\bauto ?buy off\b/.test(t)) { changes.autoBuy = false; done.push("watch only (no auto-buy)"); }
    if (/\bauto ?buy( on)?\b|\bstart buying\b|\bbuy on (its|it's) own\b/.test(t) && !/\boff\b/.test(t)) { changes.autoBuy = true; done.push("auto-buy on"); }
    if (/\bloop\b/.test(t)) { const off = /\b(off|no|stop|disable|don'?t)\b/.test(t); changes.loop = !off; done.push(`loop ${off ? "off (each coin once a day)" : "on"}`); }
    if (/\b(only|just)\s+(stocks?|equities)\b|\bstocks only\b/.test(t)) { changes.markets = "stocks"; done.push("stocks only"); }
    else if (/\b(only|just)\s+(coins?|crypto|tokens?)\b|\b(coins?|crypto) only\b/.test(t)) { changes.markets = "crypto"; done.push("coins only"); }
    else if (/\b(both|stocks and (coins|crypto)|(coins|crypto) and stocks|all markets)\b/.test(t)) { changes.markets = "both"; done.push("coins and stocks"); }
  }
  // Scan interval.
  const sc = t.match(/(?:scan|check|look)\w*\s+every\s+(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)\b/) ?? t.match(/every\s+(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)\s+(?:scan|check)/);
  if (sc) { const n = num(sc[1]), sec = /^s/.test(sc[2]) ? n : /^m/.test(sc[2]) ? n * 60 : n * 3600; changes.everySec = Math.max(15, Math.round(sec)); done.push(`scans every ${sc[1]} ${/^s/.test(sc[2]) ? "sec" : /^m/.test(sc[2]) ? "min" : "h"}${sec < 15 ? " (15 sec is the fastest)" : ""}`); }
  if (!/\btop ?20\b/.test(t)) {
    // Amounts.
    const each = t.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:each|per (?:buy|trade|coin|stock))/) ?? t.match(/(?:each buy|per trade|per buy)\s*(?:of|to|=)?\s*\$\s?(\d[\d,]*(?:\.\d+)?)/) ?? t.match(/(\d[\d,]*(?:\.\d+)?)\s?\$\s*(?:each|per)/);
    if (each) { changes.tradeUsd = num(each[1]); done.push(`$${each[1]} per buy`); }
    const bud = t.match(/budget\s*(?:of|to|=)?\s*\$\s?(\d[\d,]*(?:\.\d+)?)/) ?? t.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:budget|total|in play|max in play)/);
    if (bud) { changes.budgetUsd = num(bud[1]); done.push(`budget $${bud[1]}`); }
    const ms = t.match(/min(?:imum)?\s+score\s*(?:of|to|=)?\s*(\d+(?:\.\d+)?)/);
    if (ms) { changes.minScore = num(ms[1]); done.push(`min score ${ms[1]}`); }
    // Selling rules for all trades.
    const tpPct = t.match(/(?:sell|take[- ]?profit|tp)\w*\s+(?:each(?:\s+one)?\s+|them\s+)?(?:at|of|when(?: up)?)?\s*\+?(\d*\.?\d+)\s*%/);
    if (tpPct && !/stop/.test(t.slice(Math.max(0, (tpPct.index ?? 0) - 8), tpPct.index))) { changes.takeProfitPct = num(tpPct[1]); done.push(`sells at +${tpPct[1]}%`); }
    const tpUsd = t.match(/(?:sell|take[- ]?profit)\w*\s+(?:at|when)?\s*\$\s?(\d[\d,]*(?:\.\d+)?)\s*(?:of\s+)?(?:profit|gain|up)/) ?? t.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*profit/);
    if (tpUsd) { changes.takeProfitUsd = num(tpUsd[1]); done.push(`sells at $${tpUsd[1]} profit`); }
    if (/\bno \$ profit\b|\bclear \$ profit\b/.test(t)) { changes.takeProfitUsd = 0; done.push("no $ profit target"); }
    const sl = t.match(/stop[- ]?loss\s*(?:of|at|to|=)?\s*(\d*\.?\d+)\s*%/);
    if (sl) { changes.stopLossPct = num(sl[1]); done.push(`stop-loss −${sl[1]}%`); }
    if (/\bno stop[- ]?loss\b|\bremove (the )?stop[- ]?loss\b|\bstop[- ]?loss off\b/.test(t)) { changes.stopLossPct = 0; done.push("no stop-loss"); }
  }

  if (Object.keys(changes).length) {
    await setAllSee(userId, changes);
    return `Done: ${done.join(", ")}.`;
  }
  return help();
}

function help() {
  return [
    "I can change anything AllSee does. Try:",
    "• “turn on” / “turn off” · “watch only” / “auto buy” · “loop off” · “only stocks” / “only coins” / “both”",
    "• “$100 each” · “budget $5000” · “scan every 5 min”",
    "• “sell at 3%” · “sell at $5 profit” · “stop loss 4%” / “no stop loss”",
    "• “buy SOL” · “buy $250 of BONK” · “sell SOL at 2%” · “sell SOL at $150” · “sell everything at 2%” · “sell all now” · “sell all profitable”",
    "• “top 20 on” · “top 20 every 2 hours” · “top 20 $50 each” · “top 20 sell at 0.5%”",
    "• E-wallets: “create an e-wallet called Savings” · “send 20% of profits to Savings” (AllSee's profits) · “show my e-wallets” · “move $100 to Savings”",
    "• Schedules: “every day at 9:30am turn on” · “every weekday at 4pm turn off” · “every 4 hours buy SOL $50”",
    "• Questions: “how is AllSee doing?” · “what do you see?” · “what did you learn?” · “show my holdings”",
    "Real money is the Money → Real button (it asks you to confirm).",
  ].join("\n");
}

async function statusText(userId: string) {
  const v: any = await allSeeView(userId);
  const s = v.settings;
  const f = (l: string) => v.frames.find((x: any) => x.label === l);
  return [`AllSee is ${s.active ? "ON" : "off"}${s.top20_active ? " · Top 20 loop ON" : ""} · ${s.auto_buy === false ? "watch only" : "auto-buy"} · ${s.real_money ? "REAL money" : "paper"} · ${s.markets ?? "both"} · scans every ${Number(s.every_sec) >= 60 ? `${Number(s.every_sec) / 60} min` : `${s.every_sec} sec`}.`,
    `Profit (sold): ${money(f("24h").profit)} last 24h (${f("24h").wins}/${f("24h").closed} won) · ${money(f("7d").profit)} 7 days · ${money(f("all").profit)} all time.`,
    `Holding ${v.open.length} · $${Number(s.trade_usd)} per buy · sells at +${Number(s.take_profit_pct)}%${Number(s.take_profit_usd) > 0 ? ` or $${Number(s.take_profit_usd)} profit` : ""}${Number(s.stop_loss_pct) > 0 ? ` · stop −${Number(s.stop_loss_pct)}%` : ""}.`].join("\n");
}
function seesText(s: any) {
  const top = (s.last_scan?.top ?? []).slice(0, 10);
  if (!top.length) return "Nothing scanned yet: press Scan now (or say “turn on”).";
  return [`Top of the last scan (${s.last_scan.seen} seen):`, ...top.map((c: any) => `• ${c.symbol} — score ${Number(c.score).toFixed(2)}: ${c.signals.map((g: any) => (SIGNAL_LABEL as any)[g.key] ?? g.key).join(", ")}`)].join("\n");
}
async function learnedText(userId: string) {
  const w = await q<any>("SELECT * FROM allsee_weights WHERE user_id=$1 ORDER BY weight DESC", [userId]);
  if (!w.length) return "Nothing learned yet: AllSee learns after its first closed trades.";
  return ["What AllSee learned (how much say each signal gets):", ...w.map((x) => `• ${(SIGNAL_LABEL as any)[x.signal] ?? x.signal}: ${Number(x.weight).toFixed(2)}× (${x.wins}/${x.trades} won, avg ${(Number(x.sum_ret) / Math.max(1, Number(x.trades))).toFixed(2)}%)`)].join("\n");
}
async function holdingsText(userId: string) {
  const o = await q<any>(`SELECT t.*, a.last_price FROM allsee_trades t JOIN assets a ON a.id=t.asset_id WHERE t.user_id=$1 AND t.instance=${I()} AND t.status='open' ORDER BY t.opened_at DESC`, [userId]);
  if (!o.length) return "AllSee isn't holding anything right now.";
  return [`AllSee holds ${o.length}:`, ...o.slice(0, 20).map((t) => { const g = Number(t.entry_px) > 0 ? ((Number(t.last_price) - Number(t.entry_px)) / Number(t.entry_px)) * 100 : 0; return `• ${t.symbol}${t.kind === "top20" ? " (Top 20)" : ""}: ${g >= 0 ? "+" : ""}${g.toFixed(2)}%${t.target_pct ? ` · sells at +${Number(t.target_pct)}%` : ""}${t.target_price ? ` · or $${Number(t.target_price)}` : ""}`; })].join("\n");
}

function sellSummary(sold: { symbol: string; pnl: number }[], notSold: { symbol: string; reason: string }[], tail: string) {
  const sum = sold.reduce((a, x) => a + x.pnl, 0);
  const parts: string[] = [];
  if (sold.length) parts.push(`Sold ${sold.length}: ${sold.map((x) => `${x.symbol} ${x.pnl >= 0 ? "+" : "−"}$${Math.abs(x.pnl).toFixed(2)}`).join(", ")} (total ${sum >= 0 ? "+" : "−"}$${Math.abs(sum).toFixed(2)}).`);
  if (notSold.length) parts.push(`Not sold: ${notSold.map((x) => `${x.symbol} (${x.reason})`).join("; ")}.`);
  if (!parts.length) parts.push("Nothing was sold.");
  if (tail) parts.push(tail);
  return parts.join(" ");
}

/** Sell the holdings you picked (Sell holdings button). Anything your profit-only rule holds back sells as soon as it's in profit. */
export async function sellPicked(userId: string, tradeIds: number[]) {
  const ids = [...new Set(tradeIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 200);
  if (!ids.length) return "Pick at least one holding to sell.";
  const { sold, notSold } = await sellTradesNow(userId, ids, "You sold it (Sell holdings)");
  const held = notSold.filter((x) => !/already sold/i.test(x.reason));
  if (held.length) {
    const left = await q<any>(`SELECT id FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open' AND id = ANY($2::bigint[])`, [userId, ids]);
    for (const r of left) await setTargetPct(userId, r.id, 0.0001);
  }
  return sellSummary(sold, notSold, held.length ? "Those sell as soon as they're in profit." : "");
}

/** "Sell everything": every holding in this AllSee, right now, including ones at a loss (you asked for it). */
export async function sellEverything(userId: string) {
  const rows = await q<any>(`SELECT id FROM allsee_trades WHERE user_id=$1 AND instance=${I()} AND status='open'`, [userId]);
  if (!rows.length) return "AllSee has no holdings to sell.";
  const { sold, notSold } = await sellTradesNow(userId, rows.map((r: any) => Number(r.id)), "You sold everything", { userSell: true });
  return sellSummary(sold, notSold, "");
}
