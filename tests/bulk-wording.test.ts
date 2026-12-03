import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";

test("bulk budget changes work in everyday wording", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const b = (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,'Bee','dip_rebound_loop',$2,'running','{\"amount_usd\":100}') RETURNING id", [u, acct.id]))!;
  const amt = async () => Number((await one<any>("SELECT params FROM trading_bots WHERE id=$1", [b.id]))!.params.amount_usd);
  let r: any = await handlePrompt(u, { text: "increase all budgets by 7%" });
  assert.match(r.message.content, /Updated 1 bot/); assert.equal(await amt(), 107);
  r = await handlePrompt(u, { text: "raise all bot budgets 10%" });
  assert.match(r.message.content, /Updated 1 bot/); assert.equal(await amt(), 117.7);
  r = await handlePrompt(u, { text: "lower every trade size by 50%" });
  assert.equal(await amt(), 58.85);
});
