import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { newUser, freshPrices, assetId } from "./helpers";
import { one, q } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";
import { setChoice, getChoice } from "@/server/funding";
import { place } from "@/server/engine/engine";

const cashOf = async (u: string) => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!.cash_balance);
const walletBal = async (id: string) => Number((await one<any>("SELECT balance FROM e_wallets WHERE id=$1", [id]))!.balance);
const ctx = (u: string, scope = "talk") => ({ userId: u, source: "prompt" as const, idempotencyKey: `tw:${randomUUID()}`, actor: { type: "user" as const, id: u }, userConfirmed: true, fundingScope: scope });

test("Talk asks which wallet pays for a market before the first buy; the answer is saved by you, not by the AI", async () => {
  const me = await newUser(); await freshPrices();
  await q("DELETE FROM trading_wallet_choice WHERE user_id=$1", [me]);
  await q("UPDATE user_profiles SET ai_provider='merod' WHERE user_id=$1", [me]);
  await q("UPDATE trading_permissions SET allow_ai_prompts=true, mode='manual' WHERE user_id=$1", [me]);
  const r: any = await handlePrompt(me, { text: "Buy $100 worth of Solana" });
  assert.equal(r.message.plan.type, "wallet_pick", r.message.content);
  assert.deepEqual(r.message.plan.markets, ["crypto"]);
  assert.equal(r.message.plan.retry, "Buy $100 worth of Solana");
  assert.equal(await getChoice(me, "talk", "crypto"), undefined, "asking doesn't pick anything");
  // Typing "use a wallet for stocks" also just shows the picker.
  const r2: any = await handlePrompt(me, { text: "which wallet pays for my stock buys?" });
  assert.equal(r2.message.plan.type, "wallet_pick"); assert.deepEqual(r2.message.plan.markets, ["stock"]);
  // AllSee asks for both markets it hasn't got.
  const r3: any = await handlePrompt(me, { text: "allsee: status", allseeInstance: 2 } as any);
  assert.equal(r3.message.plan?.type, "wallet_pick"); assert.equal(r3.message.plan.scope, "allsee:2");
  // Once picked, the trade goes ahead.
  await setChoice(me, "talk", "crypto", null);
  const r4: any = await handlePrompt(me, { text: "Buy $100 worth of Solana" });
  assert.equal(r4.message.plan.type, "order");
  // The prompt pipeline never writes the pick itself.
  for (const f of ["src/server/ai/interpret.ts", "src/server/allsee-command.ts", "src/server/ewallet-prompt.ts"])
    assert.ok(!/setChoice|INSERT INTO trading_wallet_choice|UPDATE trading_wallet_choice/.test(readFileSync(f, "utf8")), `${f} must not write the wallet pick`);
});

test("a buy paid by an e-wallet leaves main cash alone, and its sale goes back to the e-wallet", async () => {
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  const w = (await one<any>("INSERT INTO e_wallets (user_id, name, balance) VALUES ($1,'Crypto pot',500) RETURNING id", [me]))!;
  await setChoice(me, "talk", "crypto", w.id);
  const cash0 = await cashOf(me);
  const { order } = await place({ asset: { assetId: sol }, side: "buy", orderType: "market", notionalUsd: 200, timeInForce: "gtc" } as any, ctx(me));
  assert.equal(order.status, "filled", order.status_reason);
  assert.ok(Math.abs(await cashOf(me) - cash0) < 0.01, `main cash unchanged (was ${cash0}, now ${await cashOf(me)})`);
  const cost = Number(order.filled_quantity) * Number(order.avg_fill_price) + Number(order.fees_usd) + Number(order.platform_fee_usd ?? 0);
  assert.ok(Math.abs(await walletBal(w.id) - (500 - cost)) < 0.02, `wallet paid ${cost}: ${await walletBal(w.id)}`);
  const lot = await one<any>("SELECT * FROM wallet_lots WHERE wallet_id=$1", [w.id]);
  assert.ok(lot && Math.abs(Number(lot.qty) - Number(order.filled_quantity)) < 1e-9);
  // Sell it all: the money goes back to the wallet, main cash still unchanged.
  const s = await place({ asset: { assetId: sol }, side: "sell", orderType: "market", percentOfPosition: 100, timeInForce: "gtc" } as any, { ...ctx(me), userSell: true });
  assert.equal(s.order.status, "filled", s.order.status_reason);
  const net = Number(s.order.filled_quantity) * Number(s.order.avg_fill_price) - Number(s.order.fees_usd) - Number(s.order.platform_fee_usd ?? 0);
  assert.ok(Math.abs(await cashOf(me) - cash0) < 0.02, "main cash still unchanged after the sale");
  assert.ok(Math.abs(await walletBal(w.id) - (500 - cost + net)) < 0.02, "sale money is back in the wallet");
  assert.equal(Number((await one<any>("SELECT qty FROM wallet_lots WHERE id=$1", [lot.id]))!.qty), 0);
});

test("a wallet that's short refuses the buy instead of using main cash", async () => {
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  const w = (await one<any>("INSERT INTO e_wallets (user_id, name, balance) VALUES ($1,'Tiny',5) RETURNING id", [me]))!;
  await setChoice(me, "allsee:1", "crypto", w.id);
  const cash0 = await cashOf(me);
  const { order } = await place({ asset: { assetId: sol }, side: "buy", orderType: "market", notionalUsd: 200, timeInForce: "gtc" } as any, ctx(me, "allsee:1"));
  assert.equal(order.status, "rejected");
  assert.match(order.status_reason, /Tiny only has \$5\.00/);
  assert.equal(await cashOf(me), cash0); assert.equal(await walletBal(w.id), 5);
});

test("AllSee never skips for the wallet: a short wallet pays for a smaller buy, an empty one lets main cash pay (noted)", async () => {
  const { placeAllSeeBuy, getAllSee, withAllSee } = await import("@/server/allsee");
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  const w = (await one<any>("INSERT INTO e_wallets (user_id, name, balance) VALUES ($1,'Real simulatoin',96) RETURNING id", [me]))!;
  await setChoice(me, "allsee:1", "crypto", w.id);
  await withAllSee(1, async () => {
    const s = await getAllSee(me);
    const mk = async () => (await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals) VALUES ($1,1,$2,'SOL','scan',1,'[]') RETURNING id`, [me, sol]))!.id;
    const cash0 = await cashOf(me);
    const r1: any = await placeAllSeeBuy(me, s, sol, 100, await mk());
    assert.equal(r1.ok, true, r1.why); assert.match(r1.note, /smaller buy: Real simulatoin had \$96\.00/); assert.equal(r1.paper, false);
    assert.ok(Math.abs(await cashOf(me) - cash0) < 0.02, "main cash untouched");
    assert.ok(await walletBal(w.id) < 5, `wallet used: ${await walletBal(w.id)}`);
    // Now it's (nearly) empty: main cash pays this time, and the trade says so.
    const r2: any = await placeAllSeeBuy(me, s, sol, 100, await mk());
    assert.equal(r2.ok, true, r2.why); assert.match(r2.note, /paid from main cash: Real simulatoin was empty/);
    assert.ok(cash0 - await cashOf(me) > 99, "main cash paid the $100 buy");
  });
});

test("AllSee leaves out coins with a broken price (e.g. 249× below their typical) and buys the next good one", async () => {
  const { brokenPrices } = await import("@/server/allsee");
  const ok = (await one<any>("INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability, price_updated_at) VALUES ('OKX1','ok','crypto','solana',$1, 6.2,'dexscreener','paper_tradable', now()) RETURNING id", [`ok-${randomUUID()}`]))!.id;
  const bad = (await one<any>("INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability, price_updated_at) VALUES ('TWOX','two','crypto','solana',$1, 6.2,'dexscreener','paper_tradable', now()) RETURNING id", [`two-${randomUUID()}`]))!.id;
  for (const id of [ok, bad]) for (let m = 15; m < 600; m += 30)
    await q("INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, source) VALUES ($1,'5m', now() - make_interval(mins => $2), 6.22,6.22,6.22,6.22,'t')", [id, m]);
  await q("UPDATE assets SET last_price=0.02499, price_hold_since=now() - interval '2 days', price_hold_n=50 WHERE id=$1", [bad]);
  const px = Number((await one<any>("SELECT last_price FROM assets WHERE id=$1", [bad]))!.last_price);
  const set = await brokenPrices([ok, bad]);
  assert.equal(set.has(ok), false);
  assert.equal(set.has(bad), px < 0.1, `TWO at $${px} is left out`);
});

test("Profit to take on an AllSee tab counts only that tab's sales (matches the tab's P&L), and taking it is tracked per tab", async () => {
  const { takeableProfit, takeProfit } = await import("@/server/ewallets");
  const me = await newUser(); await freshPrices();
  const sol = await assetId("SOL");
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [me]))!;
  const sale = async (inst: number, pnl: number) => {
    const t = (await one<any>(`INSERT INTO allsee_trades (user_id, instance, asset_id, symbol, kind, score, signals, status) VALUES ($1,$2,$3,'SOL','scan',1,'[]','closed') RETURNING id`, [me, inst, sol]))!;
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
             VALUES ($1,$2,$3,'paper',$4,'allsee',$5,'sell','market',1,true,'filled',1,100,$6)`, [me, acct.id, sol, randomUUID(), String(t.id), pnl]);
  };
  await sale(1, 4000); await sale(2, 4.07);
  const t2 = await takeableProfit(me, { allsee: 2 });
  const tab2 = t2.sources.find((x) => x.source === "allsee:2")!;
  assert.equal(tab2.realized, 4.07); assert.equal(tab2.realized24h, 4.07);
  assert.equal(t2.sources.find((x) => x.source === "allsee")!.realized, 4004.07, "the all-AllSee row still adds up every tab");
  const w = (await one<any>("INSERT INTO e_wallets (user_id, name) VALUES ($1,'Tab2 pot') RETURNING id", [me]))!;
  const r = await takeProfit(me, { walletId: w.id, source: "allsee:2" });
  assert.equal(r.amount, 4.07);
  assert.equal((await takeableProfit(me, { allsee: 2 })).sources.find((x) => x.source === "allsee:2")!.canTake, 0);
  assert.equal((await takeableProfit(me, { allsee: 1 })).sources.find((x) => x.source === "allsee:1")!.canTake, 4000, "tab 1 untouched");
  assert.equal((await takeableProfit(me)).sources.find((x) => x.source === "allsee")!.taken, 4.07, "counted in the overall AllSee row too");
});
