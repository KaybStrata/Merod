import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";
import { parseAnswers, executeJumpIn } from "@/server/jump-in";
import { newTotpSecret, totpCode } from "@/server/totp";
import { encrypt } from "@/server/crypto";

test("Jump in: answers are read from one message", () => {
  const a = parseAnswers("$500, 5 coins, 2% per loop, stop loss 4%, top 3, replace paper");
  assert.deepEqual({ ...a }, { totalUsd: 500, coins: 5, takeProfitPct: 2, stopLossPct: 4, topN: 3, keepPaper: false });
  assert.equal(parseAnswers("invest 2k and keep paper running").totalUsd, 2000);
  assert.equal(parseAnswers("invest 2k and keep paper running").keepPaper, true);
  assert.equal(parseAnswers("$1000 total, $50 per trade").perTradeUsd, 50);
  assert.equal(parseAnswers("$1000 total, $50 per trade").totalUsd, 1000);
});

test("Jump in: asks first, plans from the answers, and goes live only with 2FA + real switches + a real account", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const coins = await q<any>("SELECT id FROM assets WHERE asset_class='crypto' AND last_price > 0 ORDER BY market_cap DESC NULLS LAST LIMIT 8");
  const bot = (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params, asset_ids) VALUES ($1,'Meme loop','dip_rebound_loop',$2,'running',true,'{"amount_usd":1000,"take_profit_pct":2,"repeat":true,"dip_pct":0}',$3) RETURNING id`, [u, acct.id, coins.map((c) => c.id)]))!;
  await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot',$5,'sell','market',1,true,'filled',1,10,25)`, [u, acct.id, coins[0].id, randomUUID(), String(bot.id)]);
  const conv = (await one<any>("INSERT INTO ai_conversations (user_id, title) VALUES ($1,'jump') RETURNING id", [u]))!.id;

  const ask: any = await handlePrompt(u, { text: "replace paper money with real money using the same strategies", conversationId: conv });
  assert.match(ask.message.content, /How much real money/);
  assert.match(ask.message.content, /Meme loop: \+\$25 over 7 days/);
  const planned: any = await handlePrompt(u, { text: "$500, 5 coins, 2% per loop, stop loss 4%", conversationId: conv });
  assert.equal(planned.message.plan.type, "jump_in");
  const item = planned.message.plan.plan.items.find((i: any) => i.kind === "bot");
  assert.deepEqual({ budget: item.budgetUsd, per: item.perTradeUsd, coins: item.coins, tp: item.takeProfitPct, sl: item.stopLossPct }, { budget: 500, per: 100, coins: 5, tp: 2, sl: 4 });

  // No 2FA → refused.
  await assert.rejects(executeJumpIn(u, planned.message.plan.plan, "123456"), /authenticator/);
  // 2FA on, but real-money bots switched off → refused with what to fix.
  const secret = newTotpSecret();
  // Each 2FA code works once; this test does several go-lives, so it clears the "last used" mark before each one.
  const fresh = async () => { await q("UPDATE users SET totp_last_step=NULL WHERE id=$1", [u]); return totpCode(secret); };
  await q("UPDATE users SET totp_enabled=true, totp_secret_enc=$2 WHERE id=$1", [u, encrypt(secret, `totp:${u}`)]);
  const flags = await q<any>("SELECT key, enabled FROM feature_flags WHERE key IN ('automated_real_money','live_crypto_trading')");
  try {
    await q("UPDATE feature_flags SET enabled=false WHERE key='automated_real_money'");
    const { invalidateFlags } = await import("@/server/flags").catch(() => ({} as any)); invalidateFlags?.();
    await assert.rejects(executeJumpIn(u, planned.message.plan.plan, await fresh()), /Real-money bots are switched off/);
    // Switches on + a real wallet → a real copy is created, the paper bot pauses.
    await q("UPDATE feature_flags SET enabled=true WHERE key IN ('automated_real_money','live_crypto_trading')"); invalidateFlags?.();
    const { clearFlagCache } = await import("@/server/flags") as any; clearFlagCache?.();
    const w1 = (await one<any>("INSERT INTO trading_accounts (user_id, kind, label, provider_id, network, status) VALUES ($1,'wallet','My Solana wallet','jupiter','solana','active') RETURNING id", [u]))!.id;
    const w2 = (await one<any>("INSERT INTO trading_accounts (user_id, kind, label, provider_id, network, status) VALUES ($1,'wallet','Second wallet','jupiter','solana','active') RETURNING id", [u]))!.id;
    // A copy on the account you pick: the paper bot keeps running.
    const p1 = structuredClone(planned.message.plan.plan); const bi = p1.items.find((i: any) => i.kind === "bot"); bi.mode = "copy"; bi.accountId = w2;
    const r1 = await executeJumpIn(u, p1, await fresh());
    assert.equal(r1.done.length, 1, JSON.stringify(r1));
    const copy = (await one<any>("SELECT is_paper, account_id, params, asset_ids FROM trading_bots WHERE jumped_from=$1 AND id<>$1", [bot.id]))!;
    assert.equal(copy.is_paper, false); assert.equal(copy.account_id, w2); assert.equal(Number(copy.params.amount_usd), 100); assert.equal(copy.asset_ids.length, 5); assert.equal(Number(copy.params.stop_loss_pct), 4);
    assert.equal((await one<any>("SELECT status, is_paper FROM trading_bots WHERE id=$1", [bot.id]))!.is_paper, true, "paper bot untouched");
    // Replace (default): the original bot itself switches to real money.
    const r2 = await executeJumpIn(u, planned.message.plan.plan, await fresh());
    assert.equal(r2.done.length, 1, JSON.stringify(r2));
    const orig = (await one<any>("SELECT is_paper, account_id, jumped_from, params FROM trading_bots WHERE id=$1", [bot.id]))!;
    assert.equal(orig.is_paper, false); assert.equal(orig.jumped_from, bot.id); assert.equal(orig.account_id, w1); assert.equal(Number(orig.params.amount_usd), 100);
    // Someone else's account id is refused.
    const p3 = structuredClone(planned.message.plan.plan); p3.items.find((i: any) => i.kind === "bot").accountId = randomUUID();
    const r3 = await executeJumpIn(u, p3, await fresh());
    assert.match(r3.skipped.join(" "), /isn't one of your real accounts/);
  } finally {
    for (const f of flags) await q("UPDATE feature_flags SET enabled=$2 WHERE key=$1", [f.key, f.enabled]);
  }
});

test("2FA codes work once (no replay inside the 30-second window)", async () => {
  const { verifyStepUp } = await import("@/server/auth");
  const u = await newUser();
  const secret = newTotpSecret();
  await q("UPDATE users SET totp_enabled=true, totp_secret_enc=$2 WHERE id=$1", [u, encrypt(secret, `totp:${u}`)]);
  const c = totpCode(secret);
  assert.equal(await verifyStepUp(u, c), true);
  assert.equal(await verifyStepUp(u, c), false, "same code refused the second time");
  assert.equal(await verifyStepUp(u, totpCode(secret, Date.now() + 30_000)), true, "the next code works");
  assert.equal(await verifyStepUp(u, "000000"), false);
});

test("Jump in: 'add 1$ each to the top 10 bots/AIs, so 10$ invested in total' plans $1 a trade, top 10, $10, with a prediction", async () => {
  const a = parseAnswers("add 1$ each to the top 10 bots/AIs, so 10$ invested in total");
  assert.equal(a.perTradeUsd, 1); assert.equal(a.topN, 10); assert.equal(a.totalUsd, 10);
  assert.equal(parseAnswers("put $5 each into the top 3 bots").totalUsd, 15);
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  for (let k = 0; k < 3; k++) {
    const b = (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params, asset_ids) VALUES ($1,$2,'dip_rebound_loop',$3,'running',true,'{"amount_usd":100,"take_profit_pct":3}',$4) RETURNING id`, [u, `Bot ${k}`, acct.id, [sol.id]]))!;
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'sell','market',1,true,'filled',1,100,$6)`, [u, acct.id, sol.id, randomUUID(), String(b.id), 3 + k]);
  }
  const conv = (await one<any>("INSERT INTO ai_conversations (user_id, title) VALUES ($1,'j') RETURNING id", [u]))!.id;
  const r: any = await handlePrompt(u, { text: "add 1$ each to the top 10 bots/AIs, so 10$ invested in total", conversationId: conv });
  assert.equal(r.message.plan?.type, "jump_in", r.message.content);
  assert.match(r.message.content, /Your plan: \$10 of real money/);
  assert.match(r.message.content, /Prediction \(from your past trading\)/);
  assert.doesNotMatch(r.message.content, /VistaShares|AIS\)/);
  const bot = r.message.plan.plan.items.find((i: any) => i.kind === "bot" && i.include);
  assert.equal(bot.perTradeUsd, 1);
});

test("Real money without a 2FA code: only the owner's account, only after turning it on with a code", async () => {
  const { realMoneyStepUp, verifyStepUp } = await import("@/server/auth");
  const secret = newTotpSecret();
  const owner = await newUser();
  await q("UPDATE users SET role='super_admin', totp_enabled=true, totp_secret_enc=$2 WHERE id=$1", [owner, encrypt(secret, `totp:${owner}`)]);
  assert.equal(await realMoneyStepUp(owner, undefined), false, "off by default → code needed");
  await q("UPDATE users SET real_money_no_code=true WHERE id=$1", [owner]);
  assert.equal(await realMoneyStepUp(owner, undefined), true, "owner with the setting on → no code");
  assert.equal(await verifyStepUp(owner, undefined), false, "withdrawals etc. still need a code");
  // Someone else with the column set somehow still needs a code.
  const other = await newUser();
  await q("UPDATE users SET totp_enabled=true, totp_secret_enc=$2, real_money_no_code=true WHERE id=$1", [other, encrypt(secret, `totp:${other}`)]);
  assert.equal(await realMoneyStepUp(other, undefined), false);
  // Owner without 2FA turned on → still refused.
  await q("UPDATE users SET totp_enabled=false WHERE id=$1", [owner]);
  assert.equal(await realMoneyStepUp(owner, undefined), false);
});
