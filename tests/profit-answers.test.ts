import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { isProfitByCoin, windowOf, profitByCoin } from "@/server/ai/profit-answers";

test("“what coins/stocks were my profits for the past hour?” lists each coin/stock sold in that window with profit (sold only)", async () => {
  assert.ok(isProfitByCoin("what coins/stocks were my profits for the past hour?"));
  assert.ok(isProfitByCoin("which coins made money today"));
  assert.ok(!isProfitByCoin("buy $10 of SOL"));
  assert.equal(windowOf("what coins/stocks were my profits for the past hour?").secs, 3600);
  assert.equal(windowOf("profit by coin last 30 minutes").secs, 1800);
  assert.equal(windowOf("which coins made money this week").secs, 604800);
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const stock = (await one<any>("SELECT id, symbol FROM assets WHERE asset_class='stock' LIMIT 1"))!;
  const sell = (asset: string, pnl: number, ago: string) => q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, updated_at)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',1,true,'filled',1,10,$5, now() - $6::interval)`, [u, acct.id, asset, randomUUID(), pnl, ago]);
  await sell(sol.id, 12.5, "10 minutes"); await sell(sol.id, -2.5, "20 minutes"); await sell(stock.id, 4, "30 minutes"); await sell(sol.id, 100, "3 hours");
  const a = (await profitByCoin(u, "what coins/stocks were my profits for the past hour?"))!;
  assert.match(a, /last hour/);
  assert.match(a, /\+\$14\.00 from 3 sales/, a);
  assert.match(a, /SOL: \+\$10\.00/, a);
  assert.match(a, new RegExp(`${stock.symbol}: \\+\\$4\\.00`), a);
  assert.doesNotMatch(a, /\+\$110/, "the sale 3 hours ago isn't in the last hour");
});
