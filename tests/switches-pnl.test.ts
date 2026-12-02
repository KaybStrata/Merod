import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { scopePnl } from "@/server/pnl-scope";

test("Auto switches P&L: only trades of bots an auto switch changed", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const mk = async (name: string) => (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,$2,'dip_rebound_loop',$3,'running','{}') RETURNING id", [u, name, acct.id]))!.id;
  const tuned = await mk("Tuned"), plain = await mk("Plain");
  await q("INSERT INTO bot_activity_logs (bot_id, level, message) VALUES ($1,'instruction','Auto gainer: won $5 → $ per trade $10 → $12')", [tuned]);
  for (const [bot, pnl] of [[tuned, 7], [plain, 100]] as const)
    await q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, source_ref, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'sell','market',1,true,'filled',1,10,$6)`, [u, acct.id, sol.id, randomUUID(), String(bot), pnl]);
  const r: any = await scopePnl(u, "switches", null);
  assert.equal(r.orders, 1);
  assert.equal(r.realized, 7);
});
