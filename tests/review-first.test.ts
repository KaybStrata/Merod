import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser, freshPrices } from "./helpers";
import { one, q } from "@/server/db";
import { handlePrompt } from "@/server/ai/interpret";

test("Review first: a trade and a copy-top mimic show a review card (Approve / Edit / Decline) instead of running; “turn review off” runs them again", async () => {
  const u = await newUser({ mode: "auto_within_limits" }); await freshPrices();
  await q("UPDATE trading_permissions SET allow_ai_prompts=true WHERE user_id=$1", [u]);
  await q("UPDATE user_profiles SET ai_provider='merod' WHERE user_id=$1", [u]);
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  try {
    const on: any = await handlePrompt(u, { text: "turn review on", provider: "merod" } as any);
    assert.equal(on.message.plan?.type, "app_action", "a settings change is a card you approve (the AI never writes settings)");
    assert.equal(on.message.plan?.steps?.[0]?.values?.review_first, true);
    await q("UPDATE risk_settings SET review_first=true WHERE user_id=$1", [u]); // what Approve does through Settings
    const t: any = await handlePrompt(u, { text: "buy $10 of SOL", provider: "merod" } as any);
    assert.equal(t.message.status, "needs_approval", t.message.content);
    assert.equal(t.message.plan?.type, "order");
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM orders WHERE user_id=$1", [u]))!.n, 0, "nothing was placed before approval");
    const m: any = await handlePrompt(u, { text: "copy the top 5 most profitable wallets, put $100 in each", provider: "merod" } as any);
    assert.equal(m.message.status, "needs_approval", m.message.content);
    assert.equal(m.message.plan?.action, "mimic_top");
    assert.equal(m.message.plan?.payload?.budgetUsd, 100);
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM copy_follows WHERE follower_id=$1", [u]))!.n, 0, "no mimic started before approval");
    const off: any = await handlePrompt(u, { text: "turn review off", provider: "merod" } as any);
    assert.equal(off.message.plan?.steps?.[0]?.values?.review_first, false);
    await q("UPDATE risk_settings SET review_first=false WHERE user_id=$1", [u]);
    const t2: any = await handlePrompt(u, { text: "buy $10 of SOL", provider: "merod" } as any);
    assert.notEqual(t2.message.status, "needs_approval", "with review off the trade runs right away");
  } finally { await q("UPDATE users SET role='user' WHERE id=$1", [u]); }
});
