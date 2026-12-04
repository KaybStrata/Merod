import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { extractRules, createSkill, applySizingSkills, activeRules } from "@/server/skills";

test("CopyCat wording: 'when u make profit one coin/stock, increase next investment in the loop by . 15%' → +0.15% after a win", () => {
  assert.equal(extractRules("when u make profit one coin/stock, increase next investment in the loop by . 15%").compoundPct, 0.15);
  assert.equal(extractRules("increase my next buy by 10% after a profitable trade").compoundPct, 10);
  assert.equal(extractRules("after a loss, reduce the next investment by 5%").shrinkPct, 5);
  assert.equal(extractRules("only sell when making profit. if the sell position isnt profit, do NOT sell").compoundPct, undefined);
  // The owner's own wording (2026-12-04):
  assert.equal(extractRules("when the previous trade profitable, make the next trade purchase .01% larger").compoundPct, 0.01);
  const rv = extractRules("If a position isnt profitable, do NOT sell unless profitable or at least minimum .008%");
  assert.equal(rv.profitOnly, true); assert.equal(rv.minProfitPct, 0.008);
  assert.equal(extractRules("after a losing trade make the next buy 5% smaller").shrinkPct, 5);
});

test("Sizing skills resize a bot's next buy after a win (and log it), and also apply to AI agents", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const bot = (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params) VALUES ($1,'Loop','dip_rebound_loop',$2,'running',true,'{"amount_usd":100}') RETURNING id`, [u, acct.id]))!;
  // An old skill saved before Merod knew this rule (no compoundPct in its stored rules) still counts: the text is re-read.
  await q("INSERT INTO skills (user_id, name, instructions, rules, kind) VALUES ($1,'CopyCat','when u make profit one coin/stock, increase next investment in the loop by . 15%','{}','skill')", [u]);
  assert.equal((await activeRules(u, { source: "bot", ref: bot.id })).compoundPct, 0.15);
  const r = await applySizingSkills(u, "bot", bot.id, 4.2, "SOL");
  assert.deepEqual(r, { from: 100, to: 100.15 });
  assert.equal(Number((await one<any>("SELECT params FROM trading_bots WHERE id=$1", [bot.id]))!.params.amount_usd), 100.15);
  assert.ok(await one("SELECT 1 FROM bot_activity_logs WHERE bot_id=$1 AND message LIKE 'Skill: won +$4.20 on SOL%'", [bot.id]), "logged on the bot");
  assert.equal(await applySizingSkills(u, "bot", bot.id, -3, "SOL"), null, "no shrink rule → a loss changes nothing");
  // AI agent: strategy.tradeUsd grows too.
  await createSkill(u, "Shrink", "after a loss, reduce the next investment by 10%");
  const ag = await one<any>(`INSERT INTO agents (user_id, name, role, status, strategy) VALUES ($1,'AI one','scout','running','{"tradeUsd":50}') RETURNING id`, [u]);
  {
    assert.deepEqual(await applySizingSkills(u, "agent", ag.id, 2, "ETH"), { from: 50, to: 50.08 });
    assert.deepEqual(await applySizingSkills(u, "agent", ag.id, -2, "ETH"), { from: 50.08, to: 45.07 });
  }
});
