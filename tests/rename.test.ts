import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one } from "@/server/db";
import { renameThing } from "@/server/rename";

test("Rename: bots, agents' tabs, AllSee tabs, sub-accounts and e-wallets are renamed in place; someone else's can't be", async () => {
  const me = await newUser(), other = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [me]))!;
  const bot = (await one<any>("INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, params) VALUES ($1,'Old bot','dip_rebound_loop',$2,'paused','{}') RETURNING id", [me, acct.id]))!.id;
  assert.equal((await renameThing(me, me, "bot", bot, "  SOL   swing  ")).name, "SOL swing");
  assert.equal((await one<any>("SELECT name FROM trading_bots WHERE id=$1", [bot]))!.name, "SOL swing");
  await assert.rejects(renameThing(other, other, "bot", bot, "Hijack"), /not found/i, "only yours");
  const conv = (await one<any>("INSERT INTO ai_conversations (user_id, title) VALUES ($1,'Untitled') RETURNING id", [me]))!.id;
  await renameThing(me, me, "conversation", conv, "Morning trades");
  assert.equal((await one<any>("SELECT title FROM ai_conversations WHERE id=$1", [conv]))!.title, "Morning trades");
  await renameThing(me, me, "allsee", "2", "Meme hunter");
  assert.equal((await one<any>("SELECT name FROM allsee_settings WHERE user_id=$1 AND instance=2", [me]))!.name, "Meme hunter");
  const w1 = (await one<any>("INSERT INTO e_wallets (user_id, name) VALUES ($1,'Savings') RETURNING id", [me]))!.id;
  const w2 = (await one<any>("INSERT INTO e_wallets (user_id, name) VALUES ($1,'Fun') RETURNING id", [me]))!.id;
  await assert.rejects(renameThing(me, me, "ewallet", w2, "savings"), /already have/);
  await renameThing(me, me, "ewallet", w1, "Rainy day");
  await renameThing(me, me, "profile", me, "Kayb main");
  assert.equal((await one<any>("SELECT display_name FROM user_profiles WHERE user_id=$1", [me]))!.display_name, "Kayb main");
  await assert.rejects(renameThing(me, me, "bot", bot, "   "), /name/);
});
