import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { preBuyCheck, afterSellCheck, clearQualityCache } from "@/server/trade-quality";
import { getStrategy } from "@/server/bots/strategies";

const asset = (over: any = {}) => ({ id: randomUUID(), symbol: "ZZQ", asset_class: "crypto", change_24h: 4, liquidity_usd: 1_000_000, risk_flags: [], ...over });

test("trade quality: entry filters skip pumped / rug-flagged coins; sizing follows volatility and liquidity", async () => {
  const u = await newUser();
  await q("UPDATE risk_settings SET news_aware=false, regime_aware=false WHERE user_id=$1", [u]); clearQualityCache(u);
  assert.match((await preBuyCheck(u, asset({ change_24h: 120 }), 100)).skip!, /already up 120%/);
  assert.match((await preBuyCheck(u, asset({ risk_flags: ["possible_rug"] }), 100)).skip!, /possible_rug/);
  const wild = await preBuyCheck(u, asset({ change_24h: 30 }), 100);
  assert.equal(wild.notional, 30, "6/30 = 0.3× on a 30% mover");
  const thin = await preBuyCheck(u, asset({ change_24h: 6, liquidity_usd: 2000 }), 100);
  assert.equal(thin.notional, 20, "capped at 1% of $2,000 liquidity");
  await q("UPDATE risk_settings SET entry_filters=false, vol_sizing=false, liquidity_pct=0 WHERE user_id=$1", [u]); clearQualityCache(u);
  const off = await preBuyCheck(u, asset({ change_24h: 120, liquidity_usd: 2000 }), 100);
  assert.equal(off.skip, undefined); assert.equal(off.notional, 100, "switched off: untouched");
});

test("coin memory skips a coin that lost on the last 3 sells; auto-pause losers pauses a bot after N losses", async () => {
  const u = await newUser();
  await q("UPDATE risk_settings SET news_aware=false, regime_aware=false, auto_pause_losers=true, pause_after_losses=3 WHERE user_id=$1", [u]); clearQualityCache(u);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id, symbol, asset_class, change_24h, liquidity_usd, risk_flags FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const b = (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,'Loser','dip_rebound_loop',$2,'running','{\"amount_usd\":10}') RETURNING *", [u, acct.id]))!;
  for (let i = 0; i < 3; i++) await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot',$5,'sell','market',1,true,'filled',1,10,-2)`, [u, acct.id, sol.id, randomUUID(), String(b.id)]);
  assert.match((await preBuyCheck(u, { ...sol, change_24h: 3 }, 50)).skip!, /lost on your last 3 sells/);
  assert.equal(await afterSellCheck(b), 3);
  assert.equal((await one<any>("SELECT status FROM trading_bots WHERE id=$1", [b.id]))!.status, "paused");
});

test("trailing stop: after the target it rides the gain and sells only when it falls back from the top", () => {
  const s = getStrategy("dip_rebound_loop")!;
  const p = { amount_usd: 10, dip_pct: 0, take_profit_pct: 5, stop_loss_pct: 3, trailing_stop_pct: 2, repeat: true };
  let st: any = { phase: "holding", entry: 100, qty: 1, cycles: 0 };
  let r = s.decide({ price: 106, ts: 0, positionQty: 1 } as any, st, p); assert.equal(r.decision.action, "none", "target hit: keep riding"); st = r.state;
  r = s.decide({ price: 110, ts: 0, positionQty: 1 } as any, st, p); assert.equal(r.decision.action, "none"); st = r.state; assert.equal(st.peak, 110);
  r = s.decide({ price: 107.5, ts: 0, positionQty: 1 } as any, st, p); assert.equal(r.decision.action, "sell", "fell 2.3% from 110");
  assert.match((r.decision as any).reason, /Trailing stop/);
});

test("A/B variants: 'make 3 variants of <bot>' clones it at half size; the best keeps going", async () => {
  const { variantCommand, decideVariants } = await import("@/server/bots/variants");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const b = (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,'Dip buyer','dip_rebound_loop',$2,'running','{\"amount_usd\":100,\"take_profit_pct\":5,\"stop_loss_pct\":4,\"dip_pct\":2}') RETURNING id", [u, acct.id]))!;
  const msg = await variantCommand(u, "make 3 variants of Dip buyer");
  assert.match(msg!, /A\/B test started for Dip buyer: 3 versions, each trading \$50/);
  const group = (await one<any>("SELECT group_id FROM bot_variants WHERE bot_id=$1", [b.id]))!.group_id;
  const rows = await q<any>("SELECT bot_id FROM bot_variants WHERE group_id=$1", [group]);
  assert.equal(rows.length, 3);
  // Pretend 24h passed and variant 2 made the most.
  await q("UPDATE bot_variants SET created_at = now() - interval '25 hours' WHERE group_id=$1", [group]);
  const win = rows.find((r) => r.bot_id !== b.id)!.bot_id;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot',$5,'sell','market',1,true,'filled',1,10,12)`, [u, acct.id, sol.id, randomUUID(), String(win)]);
  assert.ok((await decideVariants()) >= 1);
  assert.equal(Number((await one<any>("SELECT params FROM trading_bots WHERE id=$1", [win]))!.params.amount_usd), 100, "winner back to full size");
  assert.equal((await one<any>("SELECT status FROM trading_bots WHERE id=$1", [b.id]))!.status, "paused", "the others are paused");
});

test("never block: quality skips become notes and the buy still goes ahead", async () => {
  const u = await newUser();
  await q("UPDATE risk_settings SET never_block=true, news_aware=false, regime_aware=false WHERE user_id=$1", [u]); clearQualityCache(u);
  const r = await preBuyCheck(u, asset({ change_24h: 120 }), 100);
  assert.equal(r.skip, undefined);
  assert.ok(r.notes.some((n) => /not blocking.*already up 120%/.test(n)));
});
