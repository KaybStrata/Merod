import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { applyFill } from "@/server/engine/engine";

test("paper: bots selling the same coin at the same moment can't sell more than is held (no phantom profit)", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id, cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost, realized_pnl) VALUES ($1,$2,$3,10,2,0)", [acct.id, sol.id, u]);
  const sell = async () => (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',10,true,'submitted') RETURNING id`, [u, acct.id, sol.id, randomUUID()]))!.id as string;
  const ids = [await sell(), await sell(), await sell()];
  await Promise.all(ids.map((id) => applyFill(id, { quantity: 10, price: 3, feeUsd: 0, fillId: randomUUID() })));
  const rows = await q<any>("SELECT status, filled_quantity, realized_pnl FROM orders WHERE id = ANY($1)", [ids]);
  const sold = rows.reduce((s, r) => s + Number(r.filled_quantity), 0);
  const pnl = rows.reduce((s, r) => s + Number(r.realized_pnl), 0);
  assert.equal(sold, 10, JSON.stringify(rows));
  assert.ok(pnl > 8 && pnl <= 10, `profit is (3-2)×10 minus fees, not phantom: ${pnl}`);
  assert.equal(rows.filter((r) => r.status === "rejected").length, 2);
  const cash = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  assert.ok(cash - Number(acct.cash_balance) <= 30.0001, `cash only grows by the coins really sold: ${cash - Number(acct.cash_balance)}`);
});

test("migration 086: undoes old phantom oversells (3 bots sold the same 10 coins) and keeps the books balanced", async () => {
  const { readFileSync } = await import("node:fs");
  const u = await newUser();
  const acct = (await one<any>("SELECT id, cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const order = async (side: string, qty: number, px: number, pnl: number, at: string) => {
    const id = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, notional_usd)
       VALUES ($1,$2,$3,'paper',$4,'bot',$5,'market',$6,true,'filled',$6,$7,$8,$6::numeric*$7::numeric) RETURNING id`, [u, acct.id, sol.id, randomUUID(), side, qty, px, pnl]))!.id;
    await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd, executed_at) VALUES ($1,$2,$3,$4,0,$5)", [id, randomUUID(), qty, px, at]);
    await q(`INSERT INTO transactions (user_id, account_id, kind, asset_id, amount, amount_usd, status, reference) VALUES ($1,$2,'trade',$3,$4,$5,'confirmed',$6)`,
      [u, acct.id, sol.id, side === "buy" ? qty : -qty, side === "buy" ? qty * px : -qty * px, id]);
    return id as string;
  };
  const t0 = Date.now() - 60_000;
  await order("buy", 10, 2, 0, new Date(t0).toISOString());
  const s1 = await order("sell", 10, 3, 10, new Date(t0 + 1000).toISOString());
  const s2 = await order("sell", 10, 3, 30, new Date(t0 + 1010).toISOString());
  const s3 = await order("sell", 10, 3, 30, new Date(t0 + 1020).toISOString());
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost, realized_pnl) VALUES ($1,$2,$3,0,0,70)", [acct.id, sol.id, u]);
  await q("UPDATE trading_accounts SET cash_balance = cash_balance - 20 + 90 WHERE id=$1", [acct.id]); // old: paid 20, got 3×30
  await q(readFileSync("migrations/086_undo_phantom_oversells.sql", "utf8"));
  const rows = await q<any>("SELECT id, status, filled_quantity, realized_pnl FROM orders WHERE id = ANY($1)", [[s1, s2, s3]]);
  const by = (id: string) => rows.find((r: any) => r.id === id);
  assert.equal(by(s1).status, "filled"); assert.equal(Number(by(s1).realized_pnl), 10);
  assert.equal(by(s2).status, "rejected"); assert.equal(Number(by(s2).realized_pnl), 0);
  assert.equal(by(s3).status, "rejected");
  const cash = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE id=$1", [acct.id]))!.cash_balance);
  assert.ok(Math.abs(cash - (Number(acct.cash_balance) - 20 + 30)) < 0.001, `cash = start − 20 paid + 30 really received: ${cash - Number(acct.cash_balance)}`);
  assert.equal(Number((await one<any>("SELECT realized_pnl FROM positions WHERE account_id=$1 AND asset_id=$2", [acct.id, sol.id]))!.realized_pnl), 10);
});
