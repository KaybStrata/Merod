import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";
import { parseWindow } from "@/server/ai/explain-pnl";

test("time windows in questions", () => {
  assert.equal(parseWindow("this past 2 minutes").range, 120);
  assert.equal(parseWindow("in the last hour").range, 3600);
  assert.equal(parseWindow("past 30 seconds").range, 30);
  assert.equal(parseWindow("last 3 days").range, 259_200);
  assert.equal(parseWindow("this week").range, 604_800);
  assert.equal(parseWindow("all time").range, null);
  assert.equal(parseWindow("today").label, "today");
});

test("'how much did I make this past 2 minutes, profit/sold only' answers with sold-trade profit only", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const sell = (pnl: number, ago: string) => q(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price, realized_pnl, updated_at)
     VALUES ($1,$2,$3,'paper',$4,'bot','sell','market',1,true,'filled',1,10,$5, now() - $6::interval)`, [u, acct.id, sol.id, randomUUID(), pnl, ago]);
  await sell(12, "30 seconds"); await sell(-2, "60 seconds"); await sell(500, "10 minutes");
  const r: any = await handlePrompt(u, { text: "how much did i make this past 2 minutes, profit/sold only" });
  assert.match(r.message.content, /Profit made in the last 2 minutes \(sold trades only\): \*\*\+\$10\.00\*\*/);
  assert.match(r.message.content, /2 trades sold: 1 at a profit \(\+\$12\.00\), 1 at a loss \(−\$2\.00\)/);
  const h: any = await handlePrompt(u, { text: "how much profit did i make in the last hour, sold only" });
  assert.match(h.message.content, /last hour.*\+\$510\.00/);
  const none: any = await handlePrompt(u, { text: "what did i make in the past 5 seconds sold only" });
  assert.match(none.message.content, /sold nothing/);
});
