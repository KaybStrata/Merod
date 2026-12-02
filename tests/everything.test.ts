import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { handlePrompt } from "@/server/ai/interpret";
import { isSummaryRequest, isAreaQuestion, windowOf, areasOf } from "@/server/ai/everything";

test("summary requests vs. commands and market questions", () => {
  for (const t of ["summarize everything", "what's happening?", "give me a status update", "catch me up", "recap today", "what happened while I was away"]) assert.ok(isSummaryRequest(t), t);
  for (const t of ["turn off auton", "buy $50 of SOL", "what happened to SOL today?", "sell everything"]) assert.ok(!isSummaryRequest(t), t);
  assert.ok(isAreaQuestion("how is auton doing?")); assert.ok(isAreaQuestion("what's in my e-wallets?"));
  assert.ok(!isAreaQuestion("turn on auton"));
  assert.equal(windowOf("summary for the last 3 hours").sec, 10_800);
  assert.equal(windowOf("recap this week").sec, 604_800);
  assert.deepEqual(areasOf("status of auton and e-wallets"), ["auton", "ewallets"]);
});

test("'summarize everything' answers from every part of Merod; one area answers just that", async () => {
  const u = await newUser();
  const r: any = await handlePrompt(u, { text: "summarize everything" });
  const c = String(r.message.content);
  for (const part of ["Everything in Merod", "💰 Money", "🎛️ Switches", "🔁 Trades", "🤖 Bots", "Bot trading: ON"]) assert.ok(c.includes(part), `${part}\n${c}`);
  const a: any = await handlePrompt(u, { text: "how is auton doing?" });
  assert.match(String(a.message.content), /⚙️ Auton/);
  assert.ok(!String(a.message.content).includes("💰 Money"), "only the area asked about");
});
