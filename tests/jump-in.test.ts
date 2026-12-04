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
  await q("UPDATE users SET totp_enabled=true, totp_secret_enc=$2 WHERE id=$1", [u, encrypt(secret, `totp:${u}`)]);
  const flags = await q<any>("SELECT key, enabled FROM feature_flags WHERE key IN ('automated_real_money','live_crypto_trading')");
  try {
    await q("UPDATE feature_flags SET enabled=false WHERE key='automated_real_money'");
    const { invalidateFlags } = await import("@/server/flags").catch(() => ({} as any)); invalidateFlags?.();
    await assert.rejects(executeJumpIn(u, planned.message.plan.plan, totpCode(secret)), /Real-money bots are switched off/);
    // Switches on + a real wallet → a real copy is created, the paper bot pauses.
    await q("UPDATE feature_flags SET enabled=true WHERE key IN ('automated_real_money','live_crypto_trading')"); invalidateFlags?.();
    const { clearFlagCache } = await import("@/server/flags") as any; clearFlagCache?.();
    await q("INSERT INTO trading_accounts (user_id, kind, label, provider_id, network, status) VALUES ($1,'wallet','My Solana wallet','jupiter','solana','active')", [u]);
    const r = await executeJumpIn(u, planned.message.plan.plan, totpCode(secret));
    assert.equal(r.done.length, 1, JSON.stringify(r));
    const real = (await one<any>("SELECT is_paper, params, asset_ids, jumped_from FROM trading_bots WHERE jumped_from=$1", [bot.id]))!;
    assert.equal(real.is_paper, false); assert.equal(Number(real.params.amount_usd), 100); assert.equal(real.asset_ids.length, 5); assert.equal(Number(real.params.stop_loss_pct), 4);
    assert.equal((await one<any>("SELECT status FROM trading_bots WHERE id=$1", [bot.id]))!.status, "paused");
  } finally {
    for (const f of flags) await q("UPDATE feature_flags SET enabled=$2 WHERE key=$1", [f.key, f.enabled]);
  }
});
