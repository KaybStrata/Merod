import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser, freshPrices, assetId } from "./helpers";
import { one, q } from "@/server/db";

test("AllSee: scans signals, buys what 2+ agree on, sells at take-profit and learns which signals paid", async () => {
  const { setAllSee, runAllSee, scan, allSeeView } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  // A liquid mover (momentum) that another Merod trader just bought (merod_buying): two signals agree.
  const a = (await one<any>("SELECT id, symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const prev = await one<any>("SELECT change_24h, volume_24h, last_price FROM assets WHERE id=$1", [a.id]);
  await q("UPDATE assets SET change_24h=199.9, volume_24h=5e8, price_updated_at=now() WHERE id=$1", [a.id]);
  const other = await newUser();
  const oacct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [other]))!;
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price)
     VALUES ($1,$2,$3,'paper',$4,'manual','buy','market',1,true,'filled',1,$5) RETURNING id`, [other, oacct.id, a.id, randomUUID(), a.last_price]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd) VALUES ($1,$2,1,$3,0)", [o.id, randomUUID(), a.last_price]);
  try {
    const c = (await scan(u)).find((x) => x.assetId === a.id)!;
    assert.ok(c, "SOL is seen");
    assert.deepEqual(c.signals.map((s) => s.key).sort(), ["merod_buying", "momentum"]);
    await setAllSee(u, { active: true, tradeUsd: 25, takeProfitPct: 5, minScore: 0.5 });
    const r1: any = await runAllSee(u);
    assert.match(r1.notes.join(" "), /Bought \$25\.00 of SOL/, JSON.stringify(r1));
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.equal(t.symbol, "SOL");
    // Price rises 10%: take-profit sells and the two signals learn from the win.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.1]);
    const r2: any = await runAllSee(u);
    assert.match(r2.notes.join(" "), /Sold SOL \+\$/, JSON.stringify(r2));
    const v: any = await allSeeView(u);
    assert.equal(v.frames[2].wins, 1);
    assert.deepEqual(v.weights.map((w: any) => [w.signal, w.trades, w.wins]).sort(), [["merod_buying", 1, 1], ["momentum", 1, 1]]);
  } finally {
    await q("UPDATE assets SET change_24h=$2, volume_24h=$3, last_price=$4 WHERE id=$1", [a.id, prev.change_24h, prev.volume_24h, prev.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee Top 20 loop: picks top meme coins + stocks, buys $100 each, sells at the target and buys again", async () => {
  const { setAllSee, runAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const meme = (await one<any>("SELECT id, symbol, change_24h, volume_24h, categories, price_updated_at, last_price FROM assets WHERE venue='solana' AND 'meme' = ANY(categories) AND last_price > 0 AND NOT ('demo_data'=ANY(risk_flags)) LIMIT 1"))!;
  await q("UPDATE assets SET change_24h=99.9, volume_24h=9e9, price_updated_at=now() WHERE id=$1", [meme.id]);
  try {
    await setAllSee(u, { top20Active: true, top20Usd: 100, top20TpPct: 0.02 });
    const r1: any = await runAllSee(u);
    assert.match(r1.notes.join(" "), /Top 20 refreshed/, JSON.stringify(r1));
    assert.match(r1.notes.join(" "), new RegExp(`Top 20: bought \\$100 of ${meme.symbol}`), JSON.stringify(r1));
    const lot = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND kind='top20' AND asset_id=$2 AND status='open'", [u, meme.id]))!;
    // +1% (well above +0.02% plus fees): it sells, then buys again on the next round.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [meme.id, Number(lot.entry_px) * 1.01]);
    const r2: any = await runAllSee(u);
    assert.match(r2.notes.join(" "), new RegExp(`Top loop: sold ${meme.symbol} \\+\\$`), JSON.stringify(r2));
    assert.match(r2.notes.join(" "), new RegExp(`Top 20: bought \\$100 of ${meme.symbol}`), "loops: buys it again");
  } finally {
    await q("UPDATE assets SET change_24h=$2, volume_24h=$3, last_price=$4 WHERE id=$1", [meme.id, meme.change_24h, meme.volume_24h, meme.last_price]);
    await q("UPDATE allsee_settings SET top20_active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee buying controls: copycat names skipped, watch-only doesn't buy, Buy button buys, sells at $ profit or your price", async () => {
  const { setAllSee, runAllSee, buyNow, setTargetPrice, isLookalike } = await import("@/server/allsee");
  assert.ok(isLookalike("BITGOIN") && isLookalike("ETHEREM") && isLookalike("BITCOINU"));
  assert.ok(!isLookalike("BTC") && !isLookalike("BONK") && !isLookalike("SOLANA"));
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const a = (await one<any>("SELECT id, symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  try {
    await setAllSee(u, { active: true, autoBuy: false, tradeUsd: 20, takeProfitPct: 50, takeProfitUsd: 1 });
    await runAllSee(u);
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1", [u]))!.n, 0, "watch only: nothing bought");
    assert.match(await buyNow(u, a.id), /Bought \$20\.00 of SOL \(paper\)/);
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    // +10% on $20 = $2 profit ≥ the $1 target (the 50% target isn't reached): sells.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.1]);
    const r: any = await runAllSee(u);
    assert.match(r.notes.join(" "), /Sold SOL/, JSON.stringify(r));
    assert.match((await one<any>("SELECT close_reason FROM allsee_trades WHERE id=$1", [t.id]))!.close_reason, /Profit reached \$/);
    // Your price: set a sell price just above entry on a new holding.
    await setAllSee(u, { takeProfitUsd: 0 });
    await buyNow(u, a.id);
    const t2 = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.match(await setTargetPrice(u, t2.id, Number(t2.entry_px) * 1.02), /sells when it reaches/);
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t2.entry_px) * 1.03]);
    await runAllSee(u);
    assert.match((await one<any>("SELECT close_reason FROM allsee_trades WHERE id=$1", [t2.id]))!.close_reason ?? "", /Reached your sell price/);
  } finally {
    await q("UPDATE assets SET last_price=$2 WHERE id=$1", [a.id, a.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee prompt box customizes everything: amounts, selling, markets, loop, Top 20, scan interval, buying, per-holding targets, schedules, questions", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { getAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  assert.match(await allSeeCommand(u, "$100 each, budget $5000, sell at 3%, stop loss 4%"), /Done:/);
  let s = await getAllSee(u);
  assert.deepEqual([Number(s.trade_usd), Number(s.budget_usd), Number(s.take_profit_pct), Number(s.stop_loss_pct)], [100, 5000, 3, 4]);
  await allSeeCommand(u, "only stocks, loop off, watch only, scan every 5 min");
  s = await getAllSee(u);
  assert.deepEqual([s.markets, s.loop, s.auto_buy, s.every_sec], ["stocks", false, false, 300]);
  await allSeeCommand(u, "sell at $5 profit and no stop loss");
  s = await getAllSee(u);
  assert.deepEqual([Number(s.take_profit_usd), Number(s.stop_loss_pct)], [5, 0]);
  await allSeeCommand(u, "top 20 on every 2 hours $50 each sell at 0.5%");
  s = await getAllSee(u);
  assert.deepEqual([s.top20_active, Number(s.top20_every_hours), Number(s.top20_usd), Number(s.top20_tp_pct)], [true, 2, 50, 0.5]);
  await allSeeCommand(u, "top 20 off");
  assert.match(await allSeeCommand(u, "buy $25 of SOL"), /Bought \$25\.00 of SOL/);
  assert.equal(Number((await getAllSee(u)).trade_usd), 100, "a one-off amount doesn't change “each buy”");
  assert.match(await allSeeCommand(u, "sell SOL at 2%"), /SOL sell at \+2%/);
  assert.match(await allSeeCommand(u, "sell SOL at $999"), /SOL sells when it reaches \$999/);
  assert.match(await allSeeCommand(u, "show my holdings"), /SOL: .*sells at \+2%.*\$999/);
  assert.match(await allSeeCommand(u, "every day at 9:30am turn on"), /Scheduled: .*turn on/);
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM prompt_schedules WHERE user_id=$1 AND prompt LIKE 'allsee:%'", [u]))!.n, 1);
  assert.match(await allSeeCommand(u, "how is AllSee doing?"), /AllSee is (ON|off)/);
  assert.match(await allSeeCommand(u, "use real money"), /Money → Real button/, "real money is never switched from text");
  assert.match(await allSeeCommand(u, "blah"), /I can change anything AllSee does/);
});

test("Merod AI on the AllSee page: AllSee commands go to AllSee; a bot made there says it's from AllSee", async () => {
  const { handlePrompt } = await import("@/server/ai/interpret");
  const { getAllSee } = await import("@/server/allsee");
  const u = await newUser({ mode: "auto_within_limits" }); await freshPrices();
  await q("UPDATE trading_permissions SET allow_ai_prompts=true WHERE user_id=$1", [u]);
  await q("UPDATE user_profiles SET ai_provider='merod' WHERE user_id=$1", [u]);
  const r1: any = await handlePrompt(u, { text: "$75 each, sell at 4%", provider: "merod", context: "allsee" } as any);
  assert.match(r1.message.content, /^AllSee: Done:/);
  assert.equal(Number((await getAllSee(u)).trade_usd), 75);
  const r2: any = await handlePrompt(u, { text: "make a bot that buys $50 of SOL after a 3% dip and sells at a 5% increase, then repeat", provider: "merod", context: "allsee" } as any);
  assert.equal(r2.message.plan?.type, "bot", r2.message.content);
  assert.match(r2.message.plan.config.name, /^AllSee · /);
  assert.match(r2.message.content, /^For AllSee: .*runs next to AllSee/s);
});

test("AllSee Buy with options: position size, sell at $ profit, loop buys again with the same settings", async () => {
  const { setAllSee, runAllSee, buyNow } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const a = (await one<any>("SELECT id, symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  try {
    await setAllSee(u, { active: true, autoBuy: false });
    assert.match(await buyNow(u, a.id, { usd: 40, targetPct: 90, targetUsd: 2, loop: true }), /Bought \$40\.00 of SOL .*Sells at \+90% or \$2 profit, then buys it again \(loop\)/);
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.deepEqual([Number(t.size_usd), Number(t.target_usd), t.loop], [40, 2, true]);
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.1]); // +10% on $40 = $4 ≥ $2
    const r: any = await runAllSee(u);
    assert.match(r.notes.join(" "), /Sold SOL.*Loop: Bought \$40\.00 of SOL/, JSON.stringify(r));
    const t2 = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.deepEqual([Number(t2.size_usd), Number(t2.target_usd), t2.loop], [40, 2, true], "the new lot keeps the same settings");
  } finally {
    await q("UPDATE assets SET last_price=$2 WHERE id=$1", [a.id, a.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee Top 20 refresh can be seconds (fastest 15)", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { getAllSee } = await import("@/server/allsee");
  const u = await newUser();
  await allSeeCommand(u, "top 20 every 30 sec");
  assert.ok(Math.abs(Number((await getAllSee(u)).top20_every_hours) - 30 / 3600) < 1e-9);
  await allSeeCommand(u, "top 20 every 5 sec");
  assert.ok(Math.abs(Number((await getAllSee(u)).top20_every_hours) - 15 / 3600) < 1e-9, "never faster than 15 seconds");
});

test("AllSee master switches: Automate turns everything on/off; Loop loops the scan and every open holding", async () => {
  const { masterSwitch, getAllSee, buyNow, setAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  await setAllSee(u, { autoBuy: false, loop: false });
  assert.match(await masterSwitch(u, "automate", true), /Automate ON/);
  let s = await getAllSee(u);
  assert.deepEqual([s.active, s.auto_buy, s.top20_active], [true, true, true]);
  const a = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await buyNow(u, a.id, { loop: false });
  assert.match(await masterSwitch(u, "loop", true), /Loop ON everywhere.*1 open holding/);
  assert.equal((await getAllSee(u)).loop, true);
  assert.equal((await one<any>("SELECT loop FROM allsee_trades WHERE user_id=$1 AND status='open' AND kind='scan'", [u]))!.loop, true);
  await masterSwitch(u, "automate", false);
  s = await getAllSee(u);
  assert.deepEqual([s.active, s.top20_active], [false, false]);
});

test("AllSee loop for a set time: buys again while time is left, stops after it runs out", async () => {
  const { setAllSee, runAllSee, buyNow } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const a = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  try {
    await setAllSee(u, { active: true, autoBuy: false });
    assert.match(await buyNow(u, a.id, { usd: 30, targetPct: 1, loop: true, loopMinutes: 120 }), /loop until/);
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.ok(t.loop_until && new Date(t.loop_until).getTime() > Date.now() + 110 * 60_000);
    await q("UPDATE allsee_trades SET loop_until = now() - interval '1 minute' WHERE id=$1", [t.id]); // time's up
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.05]);
    const r: any = await runAllSee(u);
    assert.match(r.notes.join(" "), /Loop for SOL ended/, JSON.stringify(r));
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!.n, 0, "not bought again");
  } finally {
    await q("UPDATE assets SET last_price=$2 WHERE id=$1", [a.id, a.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});

test("“buy the top 10 stocks and coins (so 20 total) and sell each at .02% profit on loop” switches the Top 20 loop on at +0.02%", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { getAllSee } = await import("@/server/allsee");
  const u = await newUser();
  const r = await allSeeCommand(u, "buy the top 10 stocks and coins (so 20 total) and sell each at .02% profit on loop");
  assert.match(r, /Top 20 loop on/);
  const s = await getAllSee(u);
  assert.equal(s.top20_active, true);
  assert.equal(Number(s.top20_tp_pct), 0.02);
  await q("UPDATE allsee_settings SET top20_active=false WHERE user_id=$1", [u]);
});

test("AllSee % change over any window comes from recorded prices", async () => {
  const { priceChanges } = await import("@/server/allsee");
  await freshPrices();
  const a = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await q("INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, source) VALUES ($1,'5m', now() - interval '2 hours 2 minutes', 1,1,1,$2,'test') ON CONFLICT DO NOTHING", [a.id, Number(a.last_price) / 1.1]);
  const c = await priceChanges([a.id], 7200);
  assert.ok(c[a.id] != null && Math.abs(c[a.id]! - 10) < 0.5, `about +10% over 2h: ${c[a.id]}`);
});

test("AllSee Rescan refreshes what it sees without buying anything", async () => {
  const { rescanOnly, getAllSee, setAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await setAllSee(u, { active: true, autoBuy: true });
  const n = await rescanOnly(u);
  assert.ok(n >= 0);
  assert.ok((await getAllSee(u)).last_scan?.at, "scan saved");
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1", [u]))!.n, 0, "nothing bought");
  await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
});

test("AllSee 'sell all profitable' sells winners right away (even with AllSee off) and never retries a refused order key", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { buyNow, getAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  const sol = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await buyNow(u, sol.id, { usd: 100 });
  await q("UPDATE allsee_settings SET active=false, top20_active=false WHERE user_id=$1", [u]);
  const t = (await one<any>("SELECT id, entry_px FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
  assert.ok(t, "bought");
  // Holding in profit: bought at half today's price. A sell under the old fixed key was refused earlier.
  await q("UPDATE allsee_trades SET entry_px=$2 WHERE id=$1", [t.id, Number(sol.last_price) / 2]);
  await q("UPDATE positions SET avg_cost=$2 WHERE asset_id=$3 AND account_id IN (SELECT id FROM accounts WHERE user_id=$1)", [u, Number(sol.last_price) / 2, sol.id]).catch(() => null);
  const acct = (await one<any>("SELECT account_id FROM orders WHERE user_id=$1 LIMIT 1", [u]))!;
  await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, time_in_force, is_paper, status, status_reason)
           SELECT $1, $2, $3, provider_id, $4, 'allsee', $5, 'sell', 'market', 1, 'gtc', true, 'rejected', 'old refusal' FROM orders WHERE user_id=$1 LIMIT 1`, [u, acct.account_id, sol.id, `allsee:${t.id}:sell`, String(t.id)]);
  const r = await allSeeCommand(u, "sell all profitable");
  assert.match(String(r), /^Sold 1/, r);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [t.id]))!.status, "closed");
  assert.ok(!(await getAllSee(u)).active, "AllSee stayed off");
});

test("AllSee Top X loop: counts are customizable (prompt + settings) and there's no total money cap", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { getAllSee, setAllSee } = await import("@/server/allsee");
  const u = await newUser();
  await setAllSee(u, { topCoins: 3, topStocks: 7 });
  let s = await getAllSee(u);
  assert.equal(Number(s.top_coins), 3); assert.equal(Number(s.top_stocks), 7);
  await allSeeCommand(u, "top 5 coins and 2 stocks");
  s = await getAllSee(u);
  assert.equal(Number(s.top_coins), 5); assert.equal(Number(s.top_stocks), 2);
  await allSeeCommand(u, "top 4 stocks and coins");
  s = await getAllSee(u);
  assert.equal(Number(s.top_coins), 4); assert.equal(Number(s.top_stocks), 4);
});

test("AllSee skills / points / rules apply to AllSee only", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { activeRules, skillNotes } = await import("@/server/skills");
  const u = await newUser();
  const r = await allSeeCommand(u, "rule: never buy BONK, max $40 per trade");
  assert.match(String(r), /AllSee/);
  await allSeeCommand(u, "point: only meme coins with rising volume today");
  const row = (await one<any>("SELECT count(*)::int AS n FROM skills WHERE user_id=$1 AND scope='allsee'", [u]))!;
  assert.equal(row.n, 2);
  const forAllSee = await activeRules(u, { source: "allsee" });
  assert.ok(forAllSee.neverBuy?.includes("BONK"), "enforced on AllSee orders");
  assert.ok(!(await activeRules(u, { source: "bot" })).neverBuy?.length, "not on bots");
  assert.ok(!(await activeRules(u)).neverBuy?.length, "not on everything else");
  assert.equal(await skillNotes(u), null, "left out of other AI answers");
  assert.match(String(await skillNotes(u, { allsee: true })), /rising volume/);
});

test("AllSee Sell holdings sells just the picked holdings", async () => {
  const { sellPicked } = await import("@/server/allsee-command");
  const { buyNow } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  const sol = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await buyNow(u, sol.id, { usd: 100 });
  const t = (await one<any>("SELECT id FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
  await q("UPDATE allsee_trades SET entry_px=$2 WHERE id=$1", [t.id, Number(sol.last_price) / 2]);
  await q("UPDATE positions SET avg_cost=$2 WHERE asset_id=$3 AND account_id IN (SELECT id FROM accounts WHERE user_id=$1)", [u, Number(sol.last_price) / 2, sol.id]).catch(() => null);
  assert.match(await sellPicked(u, [Number(t.id)]), /^Sold 1/);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [t.id]))!.status, "closed");
  assert.match(await sellPicked(u, []), /Pick at least one/);
});

test("AllSee Manual scan runs one full round per press even while AllSee is off", async () => {
  const { runAllSee, getAllSee, setAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await setAllSee(u, { active: false });
  assert.equal((await runAllSee(u) as any).skipped, "off", "the timer does nothing while off");
  const r: any = await runAllSee(u, { manual: true });
  assert.ok(!r.skipped && typeof r.seen === "number", "manual press scans");
  const s = await getAllSee(u);
  assert.ok(s.last_scan?.at && !s.active, "scanned, still off");
});

/** Make an open AllSee lot look bought at `factor` × today's price (lot + position cost). */
async function costAt(u: string, tradeId: number, assetId: string, factor: number) {
  const px = Number((await one<any>("SELECT last_price FROM assets WHERE id=$1", [assetId]))!.last_price);
  await q("UPDATE allsee_trades SET entry_px=$2 WHERE id=$1", [tradeId, px * factor]);
  await q("UPDATE positions SET avg_cost=$2 WHERE asset_id=$3 AND account_id IN (SELECT id FROM trading_accounts WHERE user_id=$1)", [u, px * factor, assetId]);
}

test("AllSee Top loop: buys the list, sells each lot at its +%, buys it again (and lots still sell with the loop off)", async () => {
  const { setAllSee, runAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const sol = (await one<any>("SELECT id, symbol FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await setAllSee(u, { active: false, top20Active: true, top20Usd: 50, top20TpPct: 1, top20EveryHours: 4 });
  await q("UPDATE allsee_settings SET top20_basket=$2, top20_refreshed_at=now() WHERE user_id=$1", [u, JSON.stringify([{ assetId: sol.id, symbol: "SOL", group: "meme", change24h: 5 }])]);
  await runAllSee(u);
  const lot1 = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open' AND kind='top20'", [u]))!;
  assert.ok(lot1 && Number(lot1.entry_px) > 0, "bought the list");
  await costAt(u, lot1.id, sol.id, 0.9); // +11%
  const r: any = await runAllSee(u);
  assert.match(r.notes.join(" "), /Top loop: sold SOL \+/, JSON.stringify(r));
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [lot1.id]))!.status, "closed");
  const lot2 = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open' AND kind='top20'", [u]))!;
  assert.ok(lot2 && lot2.id !== lot1.id, "looped: bought again");
  // Loop switched off: the open lot still sells at its target.
  await setAllSee(u, { top20Active: false });
  await costAt(u, lot2.id, sol.id, 0.9);
  await runAllSee(u);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [lot2.id]))!.status, "closed", "sold with the loop off");
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!.n, 0, "not bought again while off");
});

test("AllSee Scan lot with Loop: sells at its own target and buys again, even with AllSee off; profit-only waits without piling up refused orders", async () => {
  const { buyNow, runAllSee, setAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await buyNow(u, sol.id, { usd: 100, targetPct: 2, loop: true });
  await setAllSee(u, { active: false, top20Active: false });
  const lot = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
  // Profit-only on, and the lot is only up a hair (+2.04%, less than fees after spread): held, no refused orders, reason kept.
  await q("UPDATE risk_settings SET sell_only_in_profit=true, min_profit_pct=3 WHERE user_id=$1", [u]);
  await costAt(u, lot.id, sol.id, 0.98);
  for (let i = 0; i < 3; i++) await runAllSee(u);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [lot.id]))!.status, "open", "held by profit-only");
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM orders WHERE user_id=$1 AND side='sell'", [u]))!.n, 0, "no refused sell orders piled up");
  assert.match(String((await one<any>("SELECT wait_reason FROM allsee_trades WHERE id=$1", [lot.id]))!.wait_reason), /only selling in profit/);
  // Now well in profit: sells and the loop buys it again.
  await costAt(u, lot.id, sol.id, 0.8);
  const r: any = await runAllSee(u);
  assert.match(r.notes.join(" "), /Sold SOL \+/, JSON.stringify(r));
  assert.match(r.notes.join(" "), /Loop:/);
  const again = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
  assert.ok(again && again.id !== lot.id && again.loop && Number(again.target_pct) === 2, "bought again with the same target and loop");
});

test("AllSee box creates and names e-wallets and channels AllSee's profits to them", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const u = await newUser();
  assert.match(await allSeeCommand(u, "create an e-wallet called Rainy Day"), /Rainy Day/);
  assert.match(await allSeeCommand(u, "send 25% of profits to Rainy Day"), /AllSee profits/);
  const r = (await one<any>("SELECT r.scope, r.scope_ref, r.percent FROM e_wallet_rules r JOIN e_wallets w ON w.id=r.wallet_id WHERE r.user_id=$1 AND w.name='Rainy Day'", [u]))!;
  assert.equal(r.scope, "source"); assert.equal(r.scope_ref, "allsee"); assert.equal(Number(r.percent), 25);
  assert.match(await allSeeCommand(u, "send 10% of profits from everything to Rainy Day"), /all your profits/);
  assert.match(await allSeeCommand(u, "show my e-wallets"), /Rainy Day/);
});

test("Take AllSee profit as cash into an e-wallet (only what's left, tagged AllSee)", async () => {
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { takeableProfit, listWallets } = await import("@/server/ewallets");
  const u = await newUser(); await freshPrices();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  // Two AllSee sales made $30 and $10 profit; one Mimic sale made $5.
  for (const [src, pnl] of [["allsee", 30], ["allsee", 10], ["copy", 5]] as const)
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
             VALUES ($1,$2,$3,'paper',$4,$5,'sell','market',1,true,'filled',1,1,$6)`, [u, acct.id, sol.id, randomUUID(), src, pnl]);
  let t = await takeableProfit(u);
  assert.equal(t.sources.find((x) => x.source === "allsee")!.canTake, 40);
  assert.match(await allSeeCommand(u, "how much profit can I take?"), /\$40/);
  await allSeeCommand(u, "create an e-wallet called Vault");
  assert.match(await allSeeCommand(u, "take $25 of profit to Vault"), /Took \$25 of AllSee profit/);
  t = await takeableProfit(u);
  assert.equal(t.sources.find((x) => x.source === "allsee")!.canTake, 15, "only what's left");
  assert.equal(t.sources.find((x) => x.source === "copy")!.canTake, 5, "Mimic untouched");
  const v = (await listWallets(u)).find((w) => w.name === "Vault")!;
  assert.equal(v.balance, 25); assert.equal(v.from_allsee, 25);
  assert.match(await allSeeCommand(u, "take my profit to Vault"), /Took \$15/);
  assert.match(await allSeeCommand(u, "take my profit to Vault"), /no AllSee profit left/i);
});

test("Talk / any prompt box: 'how much profit can I take?' answers from e-wallets (not the profit-by-coin report)", async () => {
  const { isProfitByCoin } = await import("@/server/ai/profit-answers");
  const { ewalletCommand } = await import("@/server/ewallet-prompt");
  assert.equal(isProfitByCoin("how much profit can I take?"), false);
  assert.equal(isProfitByCoin("which coins made the most profit today?"), true, "profit questions still work");
  const u = await newUser();
  assert.match(String(await ewalletCommand(u, "how much profit can I take?")), /profit/i);
  assert.equal(await ewalletCommand(u, "take profit at 5%"), null, "a sell rule isn't hijacked");
});

test("Free cash for taking profit ignores old reservations of finished orders (Take works)", async () => {
  const { takeableProfit, takeProfit, createWallet } = await import("@/server/ewallets");
  const u = await newUser(); await freshPrices();
  const acct = (await one<any>("SELECT id, cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  // A finished (filled) buy whose reservation row was never removed, bigger than all the cash.
  const done = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price)
     VALUES ($1,$2,$3,'paper',$4,'allsee','buy','market',1,true,'filled',1,1) RETURNING id`, [u, acct.id, sol.id, randomUUID()]))!;
  await q("INSERT INTO cash_reservations (order_id, account_id, amount) VALUES ($1,$2,$3)", [done.id, acct.id, Number(acct.cash_balance) * 10]);
  await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'allsee','sell','market',1,true,'filled',1,1,12)`, [u, acct.id, sol.id, randomUUID()]);
  const tp = await takeableProfit(u);
  assert.ok(tp.freeCash > 1000, `free cash not eaten by a finished order's reservation: ${tp.freeCash}`);
  assert.equal(tp.canTakeNow, 12);
  const w = await createWallet(u, "Pot");
  const r = await takeProfit(u, { walletId: w.id, source: "allsee" });
  assert.equal(r.amount, 12);
});

test("Several AllSees (tabs): each has its own settings, holdings, P&L and commands", async () => {
  const { withAllSee, getAllSee, setAllSee, buyNow, allSeeView, listAllSees, createAllSee, removeAllSee } = await import("@/server/allsee");
  const { allSeeCommand } = await import("@/server/allsee-command");
  const { scopePnl } = await import("@/server/pnl-scope");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const two = await createAllSee(u, "Meme hunter");
  assert.equal(two, 2);
  await withAllSee(1, () => setAllSee(u, { tradeUsd: 25 }));
  await withAllSee(2, () => setAllSee(u, { tradeUsd: 300 }));
  assert.equal(Number((await withAllSee(1, () => getAllSee(u))).trade_usd), 25);
  assert.equal(Number((await withAllSee(2, () => getAllSee(u))).trade_usd), 300);
  await withAllSee(2, () => buyNow(u, sol.id, { usd: 100 }));
  assert.equal((await withAllSee(1, () => allSeeView(u))).open.length, 0, "AllSee 1 holds nothing");
  assert.equal((await withAllSee(2, () => allSeeView(u))).open.length, 1, "AllSee 2 holds SOL");
  // Commands in tab 2 change tab 2 only.
  await withAllSee(2, () => allSeeCommand(u, "sell at 7%"));
  assert.equal(Number((await withAllSee(2, () => getAllSee(u))).take_profit_pct), 7);
  assert.notEqual(Number((await withAllSee(1, () => getAllSee(u))).take_profit_pct), 7);
  const list = await listAllSees(u);
  assert.deepEqual(list.map((x) => x.name), ["AllSee", "Meme hunter"]);
  assert.equal(list[1].open, 1);
  // P&L for one AllSee only.
  assert.equal((await scopePnl(u, "allsee", null, null, "i1")).orders, 0);
  assert.ok((await scopePnl(u, "allsee", null, null, "i2")).orders >= 1);
  // Can't remove a tab that still holds coins; the first always stays.
  await assert.rejects(() => removeAllSee(u, 2), /still holds/);
  await assert.rejects(() => removeAllSee(u, 1), /first AllSee/);
});

test("After Jump in, a buy real money can't do (no live account / no money) is bought on paper with a note, never skipped", async () => {
  const { setAllSee, runAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await setAllSee(u, { active: false, top20Active: true, top20Usd: 50, realMoney: true });
  await q("UPDATE allsee_settings SET top20_basket=$2, top20_refreshed_at=now() WHERE user_id=$1", [u, JSON.stringify([{ assetId: sol.id, symbol: "SOL", group: "meme", change24h: 5 }])]);
  const r: any = await runAllSee(u);
  assert.match(r.notes.join(" "), /bought \$50 of SOL \(paper: real money couldn't buy\)/, JSON.stringify(r.notes));
  const t = (await one<any>("SELECT status, note FROM allsee_trades WHERE user_id=$1 AND kind='top20'", [u]))!;
  assert.equal(t.status, "open"); assert.match(t.note, /^paper: real money couldn't buy/);
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1 AND status='failed'", [u]))!.n, 0, "nothing skipped");
});

test("Sell everything: sells holdings at a loss too (only when you press it); the loop's own sells still wait for profit", async () => {
  const { buyNow, runAllSee, setAllSee } = await import("@/server/allsee");
  const { sellEverything } = await import("@/server/allsee-command");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0, sell_only_in_profit=true, min_profit_pct=0 WHERE user_id=$1", [u]);
  const sol = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await buyNow(u, sol.id, { usd: 100, targetPct: 0.0001 });
  await setAllSee(u, { active: false, top20Active: false });
  const lot = (await one<any>("SELECT id FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
  // At a loss: bought at 2× today's price.
  await q("UPDATE allsee_trades SET entry_px=$2 WHERE id=$1", [lot.id, Number(sol.last_price) * 2]);
  await q("UPDATE positions SET avg_cost=$2 WHERE asset_id=$3 AND account_id IN (SELECT id FROM trading_accounts WHERE user_id=$1)", [u, Number(sol.last_price) * 2, sol.id]);
  await runAllSee(u);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [lot.id]))!.status, "open", "the automatic sell waits for profit");
  assert.match(await sellEverything(u), /^Sold 1: SOL −\$/);
  assert.equal((await one<any>("SELECT status FROM allsee_trades WHERE id=$1", [lot.id]))!.status, "closed");
});

test("Revamp: looping holdings re-buy at the new amount, the Top list is re-picked, and nothing is sold at a loss", async () => {
  const { revampAllSee, setAllSee, withAllSee } = await import("@/server/allsee");
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  await withAllSee(1, async () => {
    await setAllSee(me, { tradeUsd: 25, top20Active: false });
    const t = (await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals, status, entry_px, qty, size_usd, loop)
       SELECT $1, 1, $2, 'SOL', 'scan', 1, '[]', 'open', last_price * 2, 0.1, 10, true FROM assets WHERE id=$2 RETURNING id`, [me, sol]))!;
    await q("UPDATE allsee_settings SET top20_refreshed_at=now() WHERE user_id=$1 AND instance=1", [me]);
    const line = await revampAllSee(me);
    assert.match(line, /Revamped/); assert.match(line, /re-buy at \$25/); assert.match(line, /Nothing was sold at a loss/);
    const row = (await one<any>("SELECT size_usd, status FROM allsee_trades WHERE id=$1", [t.id]))!;
    assert.equal(Number(row.size_usd), 25);
    assert.equal(row.status, "open", "a holding at a loss isn't sold by a revamp");
    assert.equal((await one<any>("SELECT top20_refreshed_at FROM allsee_settings WHERE user_id=$1 AND instance=1", [me]))!.top20_refreshed_at, null, "Top list is re-picked on the next round (it's off here)");
  });
});

test("Talk Revamp: revamps every AllSee tab that's on (and says what it did); typing “revamp” does the same", async () => {
  const { revampEverything } = await import("@/server/revamp");
  const { handlePrompt } = await import("@/server/ai/interpret");
  const { setAllSee, withAllSee } = await import("@/server/allsee");
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  await withAllSee(1, () => setAllSee(me, { tradeUsd: 30, active: true, autoBuy: false }));
  const t = (await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals, status, entry_px, qty, size_usd, loop)
     SELECT $1, 1, $2, 'SOL', 'scan', 1, '[]', 'open', last_price * 2, 0.1, 10, true FROM assets WHERE id=$2 RETURNING id`, [me, sol]))!;
  const r = await revampEverything(me);
  assert.match(r, /Revamped everything/); assert.match(r, /AllSee: /); assert.match(r, /Nothing was sold at a loss/);
  assert.equal(Number((await one<any>("SELECT size_usd FROM allsee_trades WHERE id=$1", [t.id]))!.size_usd), 30);
  await q("UPDATE user_profiles SET ai_provider='merod' WHERE user_id=$1", [me]);
  await q("UPDATE trading_permissions SET allow_ai_prompts=true WHERE user_id=$1", [me]);
  const p: any = await handlePrompt(me, { text: "revamp everything" });
  assert.match(p.message.content, /Revamped everything/);
});
