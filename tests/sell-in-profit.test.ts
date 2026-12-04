import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { q } from "@/server/db";
import { parseAppAction } from "@/server/ai/actions";
import { heldForProfit } from "@/server/engine/profit-guard";

test("prompt: 'update ALL bots/agents to only sell when profitable' proposes the profit-only switch", () => {
  for (const p of ["update ALL bots/agents to only sell when profitable", "never sell at a loss", "make my bots only sell in profit", "don't sell at a loss", "bots should sell only when in profit"]) {
    const a: any = parseAppAction(p);
    assert.ok(a && a.steps?.length, p);
    assert.deepEqual(a.steps[0].values, { sell_only_in_profit: true }, p);
  }
  const pct: any = parseAppAction("only sell when profitable by at least 2%");
  assert.deepEqual(pct.steps[0].values, { sell_only_in_profit: true, min_profit_pct: 2 });
  const off: any = parseAppAction("allow bots to sell at a loss again");
  assert.deepEqual(off.steps[0].values, { sell_only_in_profit: false });
  assert.equal(parseAppAction("sell 25% of NVDA"), null, "a real sell order is still a trade, not a setting");
});

test("profit guard: holds sells below cost + minimum profit only while the switch is on", async () => {
  const u = await newUser();
  assert.equal(await heldForProfit(u, 0.9, 1, "ZERO"), null, "off by default");
  await q("UPDATE risk_settings SET sell_only_in_profit=true, min_profit_pct=0.5 WHERE user_id=$1", [u]);
  const held = await heldForProfit(u, 0.9, 1, "ZERO");
  assert.match(held!, /ZERO: sale held, only selling in profit\. Bought at \$1\.00, would get \$0\.9 after fees \(down 10\.00%\); sells once it's above \$1\.005 \(up 0\.5%\)/, held!);
  assert.ok(await heldForProfit(u, 1.003, 1, "ZERO"), "below the fee cushion is still held");
  assert.equal(await heldForProfit(u, 1.01, 1, "ZERO"), null, "in profit → sells");
  assert.equal(await heldForProfit(u, 0.5, null, "ZERO"), null, "no cost basis → not blocked");
});

test("Only sell in profit covers Mimic copies, Auto and Auton too (not just bots); your own manual sell only gets a warning", async () => {
  const { one } = await import("@/server/db");
  const { preview } = await import("@/server/engine/engine");
  const { freshPrices, ctx } = await import("./helpers");
  await freshPrices();
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const eth = (await one<any>("SELECT id, last_price FROM assets WHERE symbol='ETH' ORDER BY market_cap DESC NULLS LAST LIMIT 1"))!;
  const px = Number(eth.last_price);
  await q("UPDATE risk_settings SET sell_only_in_profit=true, min_profit_pct=0.5 WHERE user_id=$1", [u]);
  // Bought 1 ETH 5% above today's price → selling now would be a loss.
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost) VALUES ($1,$2,$3,1,$4) ON CONFLICT (account_id, asset_id) DO UPDATE SET quantity=1, avg_cost=$4", [acct.id, eth.id, u, px * 1.05]);
  const sell = { asset: { assetId: eth.id }, side: "sell" as const, orderType: "market" as const, quantity: 1, timeInForce: "gtc" as const };
  const chk = (p: any) => p.checks.find((c: any) => c.name === "sell_only_in_profit");
  for (const source of ["copy", "auto", "bot", "agent", "shortcut"]) {
    const p: any = await preview(sell, ctx(u, { source }));
    assert.equal(chk(p)?.ok, false, `${source}: loss sale blocked`);
    assert.equal(chk(p)?.severity, "block", source);
  }
  const mine: any = await preview(sell, ctx(u));
  assert.equal(chk(mine)?.severity, "warn", "your own manual sell: warning only");
  // Bought 5% below today's price → in profit → copy sale goes ahead.
  await q("UPDATE positions SET avg_cost=$3 WHERE account_id=$1 AND asset_id=$2", [acct.id, eth.id, px * 0.95]);
  assert.equal(chk(await preview(sell, ctx(u, { source: "copy" })))?.ok, true, "profitable copy sale allowed");
});

test("A skill 'only sell when making profit' holds losing sales with no extra minimum, and stops the moment it's turned off", async () => {
  const { createSkill, setSkillActive } = await import("@/server/skills");
  const u = await newUser();
  const { skill } = await createSkill(u, "Upper", "only sell when making profit. if the sell position isnt profit, do NOT sell");
  assert.ok(await heldForProfit(u, 0.99, 1, "ZERO"), "at a loss → held");
  assert.ok(await heldForProfit(u, 1, 1, "ZERO"), "break-even isn't a profit → held");
  assert.equal(await heldForProfit(u, 1.001, 1, "ZERO"), null, "any profit (+0.1%) → sells: no hidden +0.5% minimum");
  await setSkillActive(u, skill.id, false);
  assert.equal(await heldForProfit(u, 0.5, 1, "ZERO"), null, "skill off → no longer holds");
  const s2 = await createSkill(u, "Two", "only sell in profit of at least 2%");
  assert.ok(await heldForProfit(u, 1.01, 1, "ZERO"), "+1% is under the 2% the skill names → held");
  assert.equal(await heldForProfit(u, 1.021, 1, "ZERO"), null);
  assert.equal(s2.enforced.join(" "), "only sell at +2% profit or more (after fees); otherwise hold and wait");
});
