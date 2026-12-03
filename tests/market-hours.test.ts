import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { marketHoursAnswer } from "@/server/ai/market-hours";
import { extractAssets, setCatalog } from "@/server/ai/parser";
import { handlePrompt } from "@/server/ai/interpret";

test("market hours: answered directly, with the right open/close times", () => {
  const wedEarly = new Date("2026-12-02T10:00:00Z"); // 5:00am New York, Wednesday
  assert.match(marketHoursAnswer("when does the stock market open?", wedEarly)!, /opens \*\*today at 9:30am Eastern\*\*, in \*\*4h 30m\*\*/);
  const wedMid = new Date("2026-12-02T17:00:00Z"); // noon New York
  assert.match(marketHoursAnswer("is the market open right now", wedMid)!, /open now/);
  const fri = new Date("2026-12-04T22:00:00Z"); // Friday 5pm New York
  assert.match(marketHoursAnswer("what time does nasdaq open", fri)!, /Monday at 9:30am/);
  assert.equal(marketHoursAnswer("buy $100 of AAPL when the market opens", wedEarly), null);
  assert.equal(marketHoursAnswer("what's the price of SOL", wedEarly), null);
});

test("everyday words are never read as assets ('market' is not Markel, 'does' is not Dots)", async () => {
  setCatalog(["MKL", "DOTS", "SOL", "AAPL"], [["Markel Group Inc.", "MKL"], ["Dots", "DOTS"], ["Apple Inc.", "AAPL"]]);
  assert.deepEqual(extractAssets("when does the stock market open?").filter((a) => a.symbol), []);
  assert.equal(extractAssets("price of apple and sol").map((a) => a.symbol).sort().join(","), "AAPL,SOL");
  const u = await newUser();
  const r: any = await handlePrompt(u, { text: "when does the stock market open?" });
  assert.match(r.message.content, /US stock market/);
  assert.doesNotMatch(r.message.content, /Markel|Dots/);
});
