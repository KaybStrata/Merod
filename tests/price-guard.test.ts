import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { one, q } from "@/server/db";

test("Price guard: a 17,000x tick is held back (no billion-dollar holdings); a real move that holds for 15 min is accepted; bad chart bars are dropped", async () => {
  const a = (await one<any>("INSERT INTO assets (symbol, name, asset_class, venue, identifier, last_price) VALUES ('GUARDX','Guard test','crypto','solana',$1, 1.00) RETURNING id", [`guard-${Date.now()}`]))!;
  const px = async () => Number((await one<any>("SELECT last_price FROM assets WHERE id=$1", [a.id]))!.last_price);
  // Normal moves go straight through.
  await q("UPDATE assets SET last_price=3 WHERE id=$1", [a.id]); assert.equal(await px(), 3);
  // A broken tick (17,000x) is held: the price stays at the last good value.
  await q("UPDATE assets SET last_price=51000 WHERE id=$1", [a.id]); assert.equal(await px(), 3);
  await q("UPDATE assets SET last_price=50000 WHERE id=$1", [a.id]); assert.equal(await px(), 3, "still held (not 15 minutes yet)");
  // A bad chart bar is not saved; a normal one is.
  await q("INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, source) VALUES ($1,'1m', now(), 50000,50000,50000,50000,'t')", [a.id]);
  await q("INSERT INTO price_bars (asset_id, timeframe, ts, open, high, low, close, source) VALUES ($1,'1m', now() - interval '1 minute', 3,3,3,3,'t')", [a.id]);
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM price_bars WHERE asset_id=$1", [a.id]))!.n, 1);
  // 15 minutes isn't enough any more (a steady bad pool fooled that): still held.
  await q("UPDATE assets SET price_hold_since = now() - interval '16 minutes', price_hold_n = 3 WHERE id=$1", [a.id]);
  await q("UPDATE assets SET last_price=52000 WHERE id=$1", [a.id]); assert.equal(await px(), 3);
  // The same new level holding for 24 hours (10+ updates) is a real move: accepted.
  await q("UPDATE assets SET price_hold_since = now() - interval '25 hours', price_hold_n = 10 WHERE id=$1", [a.id]);
  await q("UPDATE assets SET last_price=52000 WHERE id=$1", [a.id]); assert.equal(await px(), 52000);
  await q("DELETE FROM assets WHERE id=$1", [a.id]);
});

test("Price guard: one bad DEX pool can't set the price (ACR $1.00 vs $0.0000012)", async () => {
  const { pickDexPair } = await import("@/server/market/prices");
  const mk = (px: number, liq: number, q = "SOL") => ({ baseToken: { address: "ACR" }, quoteToken: { symbol: q }, priceUsd: String(px), liquidity: { usd: liq } });
  const best = pickDexPair([mk(1.0073, 900000, "USDC"), mk(0.0000012, 40000), mk(0.00000118, 25000), mk(0.00000121, 8000)], { identifier: "ACR" });
  assert.equal(Number(best.priceUsd), 0.0000012);
});
