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

test("Migration 078: real 30× meme moves are restored; bad-price buys behind a bad-tick sale get their overpaid cash back", async () => {
  const run = async (f: string) => q(readFileSync(f, "utf8"));
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  const mk = async (sym: string, px: number) => {
    const a = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability) VALUES ($1,$1,'crypto','solana',$2,$3,'dexscreener','paper_tradable') RETURNING id`, [sym, `${sym}${randomUUID().slice(0, 8)}`, px]))!;
    for (let h = 0; h < 24; h++) await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'1h', date_trunc('hour', now()) - make_interval(hours => $2), $3,$3,$3,$3,0,'dexscreener')`, [a.id, h, px]);
    return a.id as string;
  };
  const order = async (asset: string, side: string, qty: number, px: number, pnl: number, agoMin: number) => {
    const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, created_at, updated_at)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'market',$6,true,'filled',$6,$7,$8, now() - make_interval(mins => $9), now() - make_interval(mins => $9)) RETURNING id`, [u, acct.id, asset, randomUUID(), side, qty, px, pnl, agoMin]))!;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - make_interval(mins => $5))", [o.id, `f-${o.id}`, qty, px, agoMin]);
    return o.id as string;
  };
  // A meme coin that really pumped 30×: bought at $1, sold at $30 → +$290 real profit.
  const meme = await mk("PUMP", 1);
  const memeSell = await order(meme, "sell", 10, 30, 290, 120);
  // A bad tick: bought 0.0001 MU at $25M ($2,500 of paper cash) and sold everything at $25M.
  const mu = await mk("MUB", 730);
  const badBuy = await order(mu, "buy", 0.0001, 25_000_000, 0, 200);
  const badSell = await order(mu, "sell", 0.0001, 25_000_000, 0, 180);
  const c0 = await cash();
  await run("migrations/077_undo_bad_price_paper_sells.sql");
  await run("migrations/078_refine_bad_price_correction.sql");
  const ms = (await one<any>("SELECT realized_pnl, avg_fill_price, updated_at FROM orders WHERE id=$1", [memeSell]))!;
  assert.equal(Number(ms.realized_pnl), 290, "real pump profit restored");
  assert.equal(Number(ms.avg_fill_price), 30);
  assert.ok(Date.now() - new Date(ms.updated_at).getTime() > 60 * 60_000, "keeps its original time, not 'now'");
  assert.ok(Math.abs(Number((await one<any>("SELECT avg_fill_price FROM orders WHERE id=$1", [badBuy]))!.avg_fill_price) - 730) < 1, "bad buy re-priced");
  const bs = Number((await one<any>("SELECT realized_pnl FROM orders WHERE id=$1", [badSell]))!.realized_pnl);
  assert.ok(Math.abs(bs) < 1, `bad round trip nets ~0, got ${bs}`);
  // Cash: the bad sale's $2,500 "proceeds" removed (−2,500+0.073) and the bad buy's $2,500 overpaid returned → about unchanged; meme untouched.
  assert.ok(Math.abs((await cash()) - c0) < 1, `cash about unchanged, moved ${(await cash()) - c0}`);
});

test("Migration 079: a buy at a bad tick is re-priced and its sale's loss disappears; a real rug pull is left alone", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  // hours ago → price
  const coin = async (sym: string, priceAt: (hAgo: number) => number) => {
    const a = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability) VALUES ($1,$1,'crypto','solana',$2,$3,'dexscreener','paper_tradable') RETURNING id`, [sym, `${sym}${randomUUID().slice(0, 8)}`, priceAt(0)]))!;
    await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source)
             SELECT $1,'1h', date_trunc('hour', now()) - make_interval(hours => h), p, p, p, p, 0, 'dexscreener' FROM unnest($2::int[], $3::numeric[]) AS t(h, p)`,
      [a.id, Array.from({ length: 360 }, (_, h) => h), Array.from({ length: 360 }, (_, h) => priceAt(h))]);
    return a.id as string;
  };
  const fill = async (asset: string, side: string, qty: number, px: number, pnl: number, hAgo: number) => {
    const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, created_at, updated_at)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'market',$6,true,'filled',$6,$7,$8, now() - make_interval(hours => $9), now() - make_interval(hours => $9)) RETURNING id`, [u, acct.id, asset, randomUUID(), side, qty, px, pnl, hAgo]))!;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - make_interval(hours => $5))", [o.id, `f-${o.id}`, qty, px, hAgo]);
    return o.id as string;
  };
  // Bad tick: the coin sits at $0.000001; a bot "bought" 50,000 at $0.002 ($100) and sold them at the real price (−$99.95).
  const meme = await coin("GLCH", () => 0.000001);
  const buy = await fill(meme, "buy", 50_000, 0.002, 0, 100);
  const sell = await fill(meme, "sell", 50_000, 0.000001, -99.95, 99);
  // Real rug: $0.0005 until 50 hours ago, then $3e-12. A buy at $0.0005 two days before the rug is real.
  const rug = await coin("RUG", (h) => (h > 50 ? 0.0005 : 3e-12));
  const rugBuy = await fill(rug, "buy", 200_000, 0.0005, 0, 100);
  const c0 = await cash();
  await q(readFileSync("migrations/079_replay_bad_price_coins.sql", "utf8"));
  assert.ok(Math.abs(Number((await one<any>("SELECT avg_fill_price FROM orders WHERE id=$1", [buy]))!.avg_fill_price) - 0.000001) < 1e-9, "bad buy re-priced");
  assert.ok(Math.abs(Number((await one<any>("SELECT realized_pnl FROM orders WHERE id=$1", [sell]))!.realized_pnl)) < 0.01, "its sale's fake loss is gone");
  assert.ok(Math.abs((await cash()) - c0 - 99.95) < 0.01, "overpaid $99.95 back in cash");
  assert.equal(Number((await one<any>("SELECT avg_fill_price FROM orders WHERE id=$1", [rugBuy]))!.avg_fill_price), 0.0005, "real pre-rug buy untouched");
});

test("Migration 080: a young coin (14 hours old) sold at a bad tick is re-priced too", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const a = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability) VALUES ('YNG','YNG','crypto','solana',$1,0.000001,'dexscreener','paper_tradable') RETURNING id`, [`YNG${randomUUID().slice(0, 8)}`]))!;
  await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source)
           SELECT $1,'1h', date_trunc('hour', now()) - make_interval(hours => h), 0.000001, 0.000001, 0.000001, 0.000001, 0, 'dexscreener' FROM generate_series(0, 13) h`, [a.id]);
  const fill = async (side: string, qty: number, px: number, pnl: number, hAgo: number) => {
    const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, created_at, updated_at)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'market',$6,true,'filled',$6,$7,$8, now() - make_interval(hours => $9), now() - make_interval(hours => $9)) RETURNING id`, [u, acct.id, a.id, randomUUID(), side, qty, px, pnl, hAgo]))!;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - make_interval(hours => $5))", [o.id, `f-${o.id}`, qty, px, hAgo]);
    return o.id as string;
  };
  await fill("buy", 1_000_000, 0.000001, 0, 10);
  const sell = await fill("sell", 1_000_000, 1.2, 1_199_999, 9);
  await q(readFileSync("migrations/080_replay_bad_price_young_coins.sql", "utf8"));
  assert.ok(Math.abs(Number((await one<any>("SELECT realized_pnl FROM orders WHERE id=$1", [sell]))!.realized_pnl)) < 0.01, "fake $1.2M profit on a young coin removed");
});

test("Migration 081: a crashed coin's real pre-crash sale (wrongly corrected) is restored; MU's real bad tick stays corrected", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  const mk = async (sym: string, last: number) => (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability) VALUES ($1,$1,'crypto','solana',$2,$3,'dexscreener','paper_tradable') RETURNING id`, [sym, `${sym}${randomUUID().slice(0, 8)}`, last]))!.id as string;
  const fill = async (asset: string, side: string, qty: number, px: number, pnl: number, hAgo: number, orig?: number) => {
    const checks = orig ? JSON.stringify([{ name: "price_corrected", ok: true, original_price: orig, fair_price: px }]) : "[]";
    const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, checks, created_at, updated_at)
       VALUES ($1,$2,$3,'paper',$4,'copy',$5,'market',$6,true,'filled',$6,$7,$8,$9::jsonb, now() - make_interval(hours => $10), now() - make_interval(hours => $10)) RETURNING id`, [u, acct.id, asset, randomUUID(), side, qty, px, pnl, checks, hAgo]))!;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - make_interval(hours => $5))", [o.id, `f-${o.id}`, qty, px, hAgo]);
    return o.id as string;
  };
  // SCAM: copies bought 20M at $0.00007 ($1,400) three times that morning; the sale at $0.00007 was "corrected" to the
  // crashed $1.5e-10, showing a fake −$1,400 loss.
  const scam = await mk("SCAMX", 1.5e-10);
  for (const h of [30, 29, 28]) await fill(scam, "buy", 20_000_000, 0.00007, 0, h);
  const sell = await fill(scam, "sell", 60_000_000, 1.5e-10, -4200, 27, 0.00007);
  // MU: real price $730 (candles + fills before), a sale at $25M was rightly corrected to $745.
  const mu = await mk("MUX2", 730);
  await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) SELECT $1,'1h', date_trunc('hour', now()) - make_interval(hours => h), 730,730,730,730,0,'dexscreener' FROM generate_series(0, 48) h`, [mu]);
  for (const h of [30, 29, 28]) await fill(mu, "buy", 0.01, 730, 0, h);
  const muSell = await fill(mu, "sell", 0.03, 745, 0.45, 27, 25_000_000);
  const c0 = await cash();
  await q(readFileSync("migrations/081_undo_wrong_corrections_on_crashed_coins.sql", "utf8"));
  const s = (await one<any>("SELECT avg_fill_price, realized_pnl FROM orders WHERE id=$1", [sell]))!;
  assert.equal(Number(s.avg_fill_price), 0.00007, "real pre-crash price restored");
  assert.ok(Math.abs(Number(s.realized_pnl)) < 0.01, `fake −$4,200 loss gone, now ${s.realized_pnl}`);
  assert.ok(Math.abs((await cash()) - c0 - 4200) < 0.01, "the $4,200 comes back to paper cash");
  assert.equal(Number((await one<any>("SELECT avg_fill_price FROM orders WHERE id=$1", [muSell]))!.avg_fill_price), 745, "MU bad tick stays corrected");
});

test("Migration 114: a bot sale at a bad price (ACR $0.95 vs $0.000001) loses its fake profit, and e-wallet money from it goes back", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  const asset = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability)
     VALUES ('ACRX','Test ACR','crypto','solana',$1,0.000001,'dexscreener','paper_tradable') RETURNING id`, [`ACR${randomUUID().slice(0, 8)}`]))!;
  for (let h = 2; h < 72; h++)
    await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'1h', date_trunc('hour', now()) - make_interval(hours => $2), 0.000001,0.000001,0.000001,0.000001,0,'dexscreener')`, [asset.id, h]);
  const qty = 1_000_000, bad = 0.95, avg = 0.0000009;
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',$5,true,'filled',$5,$6,$7) RETURNING id`, [u, acct.id, asset.id, randomUUID(), qty, bad, (bad - avg) * qty]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - interval '30 minutes')", [o.id, `f-${o.id}`, qty, bad]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance+$2 WHERE id=$1", [acct.id, qty * bad]);
  // $300k of it was taken as cash into an e-wallet afterwards.
  const w = (await one<any>("INSERT INTO e_wallets (user_id, name, balance) VALUES ($1,'Savings',300000) RETURNING id", [u]))!;
  await q("INSERT INTO e_wallet_entries (user_id, wallet_id, kind, amount, is_paper, source) VALUES ($1,$2,'take_profit',300000,true,'bot')", [u, w.id]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance-300000 WHERE id=$1", [acct.id]);
  const before = await cash();

  await q(readFileSync("migrations/114_undo_acr_fake_sale.sql", "utf8"));
  const after = (await one<any>("SELECT avg_fill_price, realized_pnl FROM orders WHERE id=$1", [o.id]))!;
  assert.ok(Number(after.avg_fill_price) < 0.00001, `re-priced, got ${after.avg_fill_price}`);
  assert.ok(Math.abs(Number(after.realized_pnl)) < 1, `fake profit gone, now ${after.realized_pnl}`);
  assert.equal(Number((await one<any>("SELECT balance FROM e_wallets WHERE id=$1", [w.id]))!.balance), 0, "e-wallet money from it returned");
  assert.ok(Math.abs((before - (bad - 0.000001) * qty + 300000) - await cash()) < 1, "cash = before − fake proceeds + returned e-wallet money");
  const again = await cash();
  await q(readFileSync("migrations/114_undo_acr_fake_sale.sql", "utf8"));
  assert.equal(await cash(), again, "running it twice changes nothing");
});

test("Migration 115: the bad-price buy behind a 114 sale gets its overpaid cash back, capped at that sale's loss", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  const asset = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability)
     VALUES ('ACRY','Test ACR 2','crypto','solana',$1,0.000001,'dexscreener','paper_tradable') RETURNING id`, [`ACRY${randomUUID().slice(0, 8)}`]))!;
  for (let h = 2; h < 72; h++)
    await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'1h', date_trunc('hour', now()) - make_interval(hours => $2), 0.000001,0.000001,0.000001,0.000001,0,'dexscreener')`, [asset.id, h]);
  const qty = 1_000_000, buyPx = 0.075, bad = 0.95;
  const b = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, created_at)
     VALUES ($1,$2,$3,'paper',$4,'bot','buy','market',$5,true,'filled',$5,$6, now() - interval '2 hours') RETURNING id`, [u, acct.id, asset.id, randomUUID(), qty, buyPx]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - interval '2 hours')", [b.id, `f-${b.id}`, qty, buyPx]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance-$2 WHERE id=$1", [acct.id, qty * buyPx]);
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',$5,true,'filled',$5,$6,$7) RETURNING id`, [u, acct.id, asset.id, randomUUID(), qty, bad, (bad - buyPx) * qty]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0, now() - interval '30 minutes')", [o.id, `f-${o.id}`, qty, bad]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance+$2 WHERE id=$1", [acct.id, qty * bad]);
  const start = await cash() + qty * buyPx - qty * bad;   // cash before either trade

  await q(readFileSync("migrations/114_undo_acr_fake_sale.sql", "utf8"));
  assert.ok(Number((await one<any>("SELECT realized_pnl FROM orders WHERE id=$1", [o.id]))!.realized_pnl) < -70000, "after 114 the sale shows the bad buy as a loss");
  await q(readFileSync("migrations/115_undo_acr_bad_buys.sql", "utf8"));
  assert.ok(Math.abs(Number((await one<any>("SELECT realized_pnl FROM orders WHERE id=$1", [o.id]))!.realized_pnl)) < 1, "after 115 no fake loss either");
  assert.ok(Math.abs(await cash() - start) < 1, "cash is back where it was before both bad trades");
  const again = await cash();
  await q(readFileSync("migrations/115_undo_acr_bad_buys.sql", "utf8"));
  assert.equal(await cash(), again, "running it twice changes nothing");
});

test("Migration 116: the trading fee charged on a bad sale price is refunded (no fake $803k loss)", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const cash = async () => Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  const asset = (await one<any>(`INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price, price_source, tradability)
     VALUES ('ACRZ','Test ACR 3','crypto','solana',$1,0.000001,'dexscreener','paper_tradable') RETURNING id`, [`ACRZ${randomUUID().slice(0, 8)}`]))!;
  for (let h = 2; h < 72; h++)
    await q(`INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, volume, source) VALUES ($1,'1h', date_trunc('hour', now()) - make_interval(hours => $2), 0.000001,0.000001,0.000001,0.000001,0,'dexscreener')`, [asset.id, h]);
  const qty = 1_000_000, bad = 0.95, avg = 0.000001, fee = qty * bad * 0.01;
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, fees_usd)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',$5,true,'filled',$5,$6,$7,$8) RETURNING id`, [u, acct.id, asset.id, randomUUID(), qty, bad, (bad - avg) * qty - fee, fee]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,$5, now() - interval '30 minutes')", [o.id, `f-${o.id}`, qty, bad, fee]);
  await q("UPDATE trading_accounts SET cash_balance=cash_balance+$2 WHERE id=$1", [acct.id, qty * bad - fee]);
  const start = await cash() - (qty * bad - fee);
  for (const f of ["114_undo_acr_fake_sale", "115_undo_acr_bad_buys", "116_refund_fees_on_bad_price_sales"]) await q(readFileSync(`migrations/${f}.sql`, "utf8"));
  const after = (await one<any>("SELECT realized_pnl, fees_usd FROM orders WHERE id=$1", [o.id]))!;
  assert.ok(Math.abs(Number(after.realized_pnl)) < 1, `no fake profit or loss, got ${after.realized_pnl}`);
  assert.ok(Number(after.fees_usd) < 0.02, `fee is on the real value now, got ${after.fees_usd}`);
  assert.ok(Math.abs(await cash() - (start + qty * avg)) < 1, "cash = before + what the coins were really worth");
  const again = await cash();
  await q(readFileSync("migrations/116_refund_fees_on_bad_price_sales.sql", "utf8"));
  assert.equal(await cash(), again);
});
