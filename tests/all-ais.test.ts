import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { handlePrompt } from "@/server/ai/interpret";

test("All AIs: Modo's rules still place trades; questions still get an answer without AI keys", async () => {
  const u = await newUser();
  const r: any = await handlePrompt(u, { text: "buy $10 of SOL", combine: true, book: "paper" });
  assert.match(r.message.content, /SOL/);
  const q: any = await handlePrompt(u, { text: "what is the price of SOL?", combine: true });
  assert.ok(String(q.message.content).length > 0);
});
