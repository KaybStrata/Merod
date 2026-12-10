import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";

/** A fresh stock with a week of $0.08 hourly prices (like ABTS before it "jumped" to $1.51). */
async function pennyStock() {
  const sym = `SPL${Math.floor(Math.random() * 1e6)}`;
  const a = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, tradability, last_price, price_updated_at) SELECT $1,$1,'stock',venue,$1,tradability,1.51,now() FROM assets WHERE asset_class='stock' LIMIT 1 RETURNING id`, [sym]))!;
  for (let h = 30; h < 24 * 7; h += 3)
    await q("INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, source) VALUES ($1,'1h', now() - make_interval(hours => $2::int), 0.08,0.08,0.08,0.08,'test')", [a.id, h]);
  return a.id as string;
}

test("migration 087: a stock sold after an overnight 18× jump (reverse split / bad quote) is re-priced — no fake profit", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id, cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const st = await pennyStock();
  const order = async (side: string, qty: number, px: number, pnl: number, at: string) => {
    const id = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, notional_usd)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'market',$6,true,'filled',$6,$7,$8,$6::numeric*$7::numeric) RETURNING id`, [u, acct.id, st, randomUUID(), side, qty, px, pnl]))!.id;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0,$5)", [id, randomUUID(), qty, px, at]);
    await q(`INSERT INTO transactions (user_id, account_id, kind, asset_id, amount, amount_usd, status, reference) VALUES ($1,$2,'trade',$3,$4,$5,'confirmed',$6)`,
      [u, acct.id, st, side === "buy" ? qty : -qty, side === "buy" ? qty * px : -qty * px, id]);
    return id as string;
  };
  await order("buy", 1000, 0.085, 0, new Date(Date.now() - 3 * 86400_000).toISOString());
  const sell = await order("sell", 1000, 1.51, 1425, new Date(Date.now() - 60_000).toISOString());
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost, realized_pnl) VALUES ($1,$2,$3,0,0,1425)", [acct.id, st, u]);
  await q("UPDATE trading_accounts SET cash_balance = cash_balance - 85 + 1510 WHERE id=$1", [acct.id]);
  await q(readFileSync("migrations/087_undo_stock_split_jumps.sql", "utf8"));
  const o = (await one<any>("SELECT realized_pnl, avg_fill_price FROM orders WHERE id=$1", [sell]))!;
  assert.ok(Math.abs(Number(o.avg_fill_price) - 0.08) < 1e-9, `re-priced to last week's price: ${o.avg_fill_price}`);
  assert.ok(Math.abs(Number(o.realized_pnl) - -5) < 0.01, `profit is what really happened (0.08 − 0.085) × 1000: ${o.realized_pnl}`);
  const cash = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  assert.ok(Math.abs(cash - (Number(acct.cash_balance) - 85 + 80)) < 0.001, `cash: ${cash - Number(acct.cash_balance)}`);
});

test("stock guard: buys at a real big move go through (only a 20×+ broken quote waits); old-price shares can't be sold at a jumped price", async () => {
  const { preview } = await import("@/server/engine/engine");
  const u = await newUser({ mode: "auto_within_limits" });
  const st = await pennyStock();
  const ctx = () => ({ userId: u, source: "bot" as const, sourceRef: "t", idempotencyKey: `sg${Date.now()}${Math.random()}`, actor: { type: "bot" as const, id: "t" } } as any);
  const bad = (plan: any) => plan.checks.find((x: any) => x.name === "price_sane" && !x.ok);
  // 18.9× in a week (like ABTS / YSXT): the new price is real for a buyer.
  await q("UPDATE assets SET last_price=1.51, price_updated_at=now() WHERE id=$1", [st]);
  assert.equal(bad(await preview({ asset: { assetId: st }, side: "buy", orderType: "market", notionalUsd: 10, timeInForce: "gtc" } as any, ctx())), undefined);
  // 25×: a broken quote, wait.
  await q("UPDATE assets SET last_price=2.0, price_updated_at=now() WHERE id=$1", [st]);
  const c = bad(await preview({ asset: { assetId: st }, side: "buy", orderType: "market", notionalUsd: 10, timeInForce: "gtc" } as any, ctx()));
  assert.ok(c); assert.match(c!.message, /jumped/);
  // Shares bought at the old $0.085 can't be sold at the jumped $1.51 (reverse split = fake profit)…
  await q("UPDATE assets SET last_price=1.51, price_updated_at=now() WHERE id=$1", [st]);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost, realized_pnl) VALUES ($1,$2,$3,100,0.085,0)", [acct.id, st, u]);
  assert.ok(bad(await preview({ asset: { assetId: st }, side: "sell", orderType: "market", percentOfPosition: 100, timeInForce: "gtc" } as any, ctx())));
  // …but shares bought near the new level sell normally.
  await q("UPDATE positions SET avg_cost=1.2 WHERE account_id=$1 AND asset_id=$2", [acct.id, st]);
  assert.equal(bad(await preview({ asset: { assetId: st }, side: "sell", orderType: "market", percentOfPosition: 100, timeInForce: "gtc" } as any, ctx())), undefined);
});
