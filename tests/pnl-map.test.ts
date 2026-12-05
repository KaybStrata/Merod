import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";

test("profit map + frames: net, winners and losers, and coins still held", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  for (const pnl of [50, -80, 10])
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
       VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',1,true,'filled',1,10,$5)`, [u, acct.id, sol.id, randomUUID(), pnl]);
  const { profitMap, profitFrames } = await import("@/server/pnl-map");
  const body: any = await profitMap(u);
  const all = body.rows.find((r: any) => r.key === "all").cells.at(-1);
  assert.deepEqual({ net: all.profit, gains: all.gains, losses: all.losses, wins: all.wins, losers: all.losers }, { net: -20, gains: 60, losses: -80, wins: 2, losers: 1 });
  assert.ok(body.held);
  const fr: any = await profitFrames(u, NaN);
  const f = fr.frames.find((x: any) => x.label === "1m");
  assert.equal(f.lost, 1); assert.equal(f.gains, 60); assert.equal(f.losses, -80);
  // Coins/crypto vs stocks.
  const aapl = (await one<any>("SELECT id FROM assets WHERE asset_class IN ('stock','etf') LIMIT 1"))!;
  await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',1,true,'filled',1,10,7)`, [u, acct.id, aapl.id, randomUUID()]);
  const g = (await profitFrames(u, NaN)).frames.find((x: any) => x.label === "1m") as any;
  assert.equal(g.profit, -13);
  assert.deepEqual([g.crypto.profit, g.crypto.sold, g.stocks.profit, g.stocks.sold], [-20, 3, 7, 1]);
});
