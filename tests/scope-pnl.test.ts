import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { scopePnl } from "@/server/pnl-scope";

test("P&L per group: bots, Mimic and all trades each count only their own trades; one bot alone; empty still draws a line", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const asset = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const empty = await scopePnl(u, "bot", 3600);
  assert.equal(empty.orders, 0);
  assert.ok(empty.points.length >= 2, "a flat line from $0 even with no trades");
  const order = (source: string, ref: string, side: string, px: number, pnl: number, mins: number) => q(
    `INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, updated_at)
     VALUES ($1,$2,$3,'paper',$4,$5,$6,$7,'market',1,true,'filled',1,$8,$9, now() - make_interval(mins => $10::int))`, [u, acct.id, asset.id, randomUUID(), source, ref, side, px, pnl, mins]);
  const b1 = randomUUID(), b2 = randomUUID();
  await order("bot", b1, "buy", 10, 0, 30); await order("bot", b1, "sell", 14, 4, 20);
  await order("bot", b2, "buy", 10, 0, 30); await order("bot", b2, "sell", 11, 1, 20);
  await order("copy", "m", "buy", 10, 0, 30); await order("copy", "m", "sell", 20, 10, 20);
  assert.equal((await scopePnl(u, "bot", 3600)).period.realized, 5);
  assert.equal((await scopePnl(u, "copy", 3600)).period.realized, 10);
  assert.equal((await scopePnl(u, "trades", 3600)).period.realized, 15);
  assert.equal((await scopePnl(u, "bot", 3600, null, b1)).period.realized, 4, "one bot alone");
});

test("chat: \"explain my bots P&L\" splits real profit from open positions and says how much was put in", async () => {
  const { explainPnl } = await import("@/server/ai/explain-pnl");
  const { randomUUID } = await import("node:crypto");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const asset = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const order = (side: string, px: number, pnl: number) => q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, updated_at) VALUES ($1,$2,$3,'paper',$4,'bot','b1',$5,'market',1,true,'filled',1,$6,$7, now() - interval '10 minutes')`, [u, acct.id, asset.id, randomUUID(), side, px, pnl]);
  await order("buy", 100, 0); await order("sell", 110, 10);
  const r = await explainPnl(u, "explain my bots pnl, is this profit?");
  assert.match(r!, /Real profit: \+\$10\.00 from 1 trade/);
  assert.match(r!, /Money put in: \$100\.00 spent on buys/);
  assert.match(r!, /paper money/);
  assert.equal(await explainPnl(u, "what is the profit potential of SOL"), null, "market questions go elsewhere");
});

test("P&L shows the money put in to make the sold profit (cost of what was sold) and its return", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const a = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  // Bought 10 @ $10 ($100), sold 10 @ $12 ($120) for +$20 → $100 put in, +20%.
  for (const [side, px, pnl] of [["buy", 10, null], ["sell", 12, 20]] as const)
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
             VALUES ($1,$2,$3,'paper',$4,'allsee',$5,'market',10,true,'filled',10,$6,$7)`, [u, acct.id, a.id, randomUUID(), side, px, pnl ?? 0]);
  const r: any = await scopePnl(u, "allsee", 86400);
  assert.equal(r.period.realized, 20);
  assert.equal(r.period.costSold, 100);
  assert.equal(r.costSold, 100);
});
