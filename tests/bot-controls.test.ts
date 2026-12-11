import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser, freshPrices } from "./helpers";
import { one, q } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";
import { preview } from "@/server/engine/engine";

test("master 'Bot trading' switch: off stops bot orders (even with never-block) but keeps each bot's own on/off; prompts still trade", async () => {
  const u = await newUser({ mode: "auto_within_limits" }); await freshPrices();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' AND last_price IS NOT NULL LIMIT 1"))!;
  const b = (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,'Keeper','dip_rebound_loop',$2,'running','{\"amount_usd\":10}') RETURNING id", [u, acct.id]))!;
  await q("UPDATE risk_settings SET never_block=true WHERE user_id=$1", [u]);
  const r: any = await handlePrompt(u, { text: "turn off bot trading" });
  assert.match(String(r.message.content), /Bot trading is OFF/);
  assert.equal((await one<any>("SELECT status FROM trading_bots WHERE id=$1", [b.id]))!.status, "running", "the bot keeps its own switch");
  const intent: any = { asset: { assetId: sol.id }, side: "buy", orderType: "market", notionalUsd: 5, timeInForce: "gtc" };
  const ctx = (source: string) => ({ userId: u, source: source as any, sourceRef: "t", idempotencyKey: `${source}${Date.now()}${Math.random()}`, actor: { type: "bot" as const, id: "t" } });
  const blocked = await preview(intent, ctx("bot"));
  assert.equal(blocked.decision, "rejected"); assert.match(blocked.decisionReason, /Bot trading is turned off/);
  assert.notEqual((await preview(intent, ctx("prompt"))).decision, "rejected", "prompts aren't affected");
  const due = await q<any>(`SELECT id FROM trading_bots WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM risk_settings r WHERE r.user_id=trading_bots.user_id AND r.bot_trading=false)`, [b.id]);
  assert.equal(due.length, 0, "the runner skips it");
  const on: any = await handlePrompt(u, { text: "turn bot trading back on" });
  assert.match(String(on.message.content), /Bot trading is ON: the 1 bot/);
  assert.equal((await preview(intent, ctx("bot"))).decision, "execute");
});

test("prompts: 'delete bot <name>' deletes just that bot (even while running); others stay", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const mk = async (name: string) => (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,$2,'dip_rebound_loop',$3,'running','{\"amount_usd\":10}') RETURNING id", [u, name, acct.id]))!;
  const a = await mk("Dip buyer"), b = await mk("Momentum");
  const r: any = await handlePrompt(u, { text: "delete bot Dip buyer" });
  assert.match(String(r.message.content), /Deleted 1 of 1/, String(r.message.content));
  assert.equal(await one("SELECT 1 FROM trading_bots WHERE id=$1", [a.id]), null);
  assert.ok(await one("SELECT 1 FROM trading_bots WHERE id=$1", [b.id]));
});

test("Revamp bots: running and errored bots re-check now, finished loops restart if allowed, holdings are kept, paused bots are left alone", async () => {
  const { revampBots } = await import("@/server/bots/runner");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const mk = async (name: string, status: string, state: any, params: any = { amount_usd: 10 }) =>
    (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params, state, last_tick_at) VALUES ($1,$2,'dip_rebound_loop',$3,$4,$5,$6, now()) RETURNING id", [u, name, acct.id, status, JSON.stringify(params), JSON.stringify(state)]))!.id;
  const done = await mk("Done", "running", { phase: "done", cycles: 3, fails: 2 }, { amount_usd: 10, repeat: true, max_cycles: 5 });
  const hold = await mk("Hold", "running", { phase: "holding", entry: 1.5, qty: 4, fails: 4, waitNote: "old" });
  const err = await mk("Err", "error", { phase: "waiting_dip", ref: 2 });
  const paused = await mk("Paused", "paused", { phase: "holding", entry: 1, qty: 1, fails: 1 });
  const r = await revampBots(u);
  assert.equal(r.bots, 3); assert.equal(r.restarted, 1); assert.equal(r.reopened, 1);
  const get = async (id: string) => (await one<any>("SELECT status, state, last_tick_at FROM trading_bots WHERE id=$1", [id]))!;
  const d = await get(done); assert.equal(d.state.phase, "waiting_dip"); assert.equal(d.state.fails, undefined); assert.equal(d.last_tick_at, null);
  const h = await get(hold); assert.equal(h.state.phase, "holding"); assert.equal(h.state.entry, 1.5); assert.equal(h.state.qty, 4); assert.equal(h.state.waitNote, undefined);
  assert.equal((await get(err)).status, "running");
  const p = await get(paused); assert.equal(p.status, "paused"); assert.equal(p.state.fails, 1, "paused bots untouched");
  // A loop that used up its cycles stays done.
  const capped = await mk("Capped", "running", { phase: "done", cycles: 5 }, { amount_usd: 10, max_cycles: 5 });
  await revampBots(u, [capped]);
  assert.equal((await get(capped)).state.phase, "done");
});
