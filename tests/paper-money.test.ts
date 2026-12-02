import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";
import { parseMoney } from "@/server/wallet/funding";

test("paper money: any amount by chat, over the old $10M cap", async () => {
  assert.equal(parseMoney("add 2.5 million paper money"), 2_500_000);
  assert.equal(parseMoney("give me $50k paper cash"), 50_000);
  assert.equal(parseMoney("add $1,250,000.50"), 1_250_000.5);
  const u = await newUser();
  const before = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!.cash_balance);
  const r: any = await handlePrompt(u, { text: "add 50 billion paper money" });
  assert.match(r.message.content, /Added \$50,000,000,000\.00 to your paper account/);
  const after = Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!.cash_balance);
  assert.equal(after - before, 50e9);
  const r2: any = await handlePrompt(u, { text: "take out $1000 of paper cash" });
  assert.match(r2.message.content, /Took out \$1,000\.00/);
});
