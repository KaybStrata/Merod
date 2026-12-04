import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { sanePrice, pickDexPair } from "@/server/market/prices";

test("Bad DEX prices: a 20×+ jump is ignored until 3 reads agree; pools quoted in odd tokens lose", () => {
  const a = { id: randomUUID(), last_price: 730, price_source: "dexscreener" };
  assert.equal(sanePrice(a, 745), true);
  assert.equal(sanePrice(a, 25_345_075), false, "MU at $25M is ignored");
  assert.equal(sanePrice(a, 740), true, "normal price clears the pending jump");
  // A real 30× pump that every read agrees on is accepted on the 3rd read.
  const b = { id: randomUUID(), last_price: 0.001, price_source: "dexscreener" };
  assert.equal(sanePrice(b, 0.03), false); assert.equal(sanePrice(b, 0.031), false); assert.equal(sanePrice(b, 0.032), true);
  const pairs = [
    { baseToken: { address: "MINT" }, quoteToken: { symbol: "WEIRD" }, priceUsd: "25345075", liquidity: { usd: 9e12 } },
    { baseToken: { address: "MINT" }, quoteToken: { symbol: "SOL" }, priceUsd: "731", liquidity: { usd: 2e6 } },
  ];
  assert.equal(pickDexPair(pairs, { identifier: "MINT" }).priceUsd, "731");
});

test("Migration 077 re-prices a paper sell filled at a bad tick and takes the fake profit back out of paper cash", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id, cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const asset = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability)
     VALUES ('MUX','Test MU','crypto','solana',$1,730,'dexscreener','paper_tradable') RETURNING id`, [`MU${randomUUID().slice(0, 8)}`]))!;
  for (let h = 0; h < 24; h++)
    await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'1h', date_trunc('hour', now()) - make_interval(hours => $2), 730,731,729,730,0,'dexscreener')`, [asset.id, h]);
  // The glitch candle.
  await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'5m', now() - interval '3 hours', 25345075,25345075,25345075,25345075,0,'dexscreener')
           ON CONFLICT DO NOTHING`, [asset.id]);
  const qty = 0.1331298486612198, bad = 25_345_075.04, avg = 730.28;
  const realized = (bad - avg) * qty;
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',$5,true,'filled',$5,$6,$7) RETURNING id`, [u, acct.id, asset.id, randomUUID(), qty, bad, realized]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - interval '3 hours')", [o.id, `f-${o.id}`, qty, bad]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance+$2 WHERE id=$1", [acct.id, qty * bad]);
  const cashBefore = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);

  await q(readFileSync("migrations/077_undo_bad_price_paper_sells.sql", "utf8"));
  const after = (await one<any>("SELECT avg_fill_price, realized_pnl, checks FROM orders WHERE id=$1", [o.id]))!;
  assert.ok(Math.abs(Number(after.avg_fill_price) - 730) < 1, `re-priced to ~$730, got ${after.avg_fill_price}`);
  assert.ok(Math.abs(Number(after.realized_pnl)) < 1, `fake $3.1M profit gone, now ${after.realized_pnl}`);
  assert.ok(after.checks.some((c: any) => c.name === "price_corrected" && Number(c.original_price) === bad), "original kept");
  const cashAfter = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  assert.ok(Math.abs(cashBefore - cashAfter - (bad - 730) * qty) < 1, "paper cash reduced by the fake profit");
  // Running it again changes nothing.
  await q(readFileSync("migrations/077_undo_bad_price_paper_sells.sql", "utf8"));
  assert.equal(Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance), cashAfter);
});
