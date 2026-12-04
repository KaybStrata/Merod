import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { ruleReader, normalizeSpoken } from "@/server/learning/materials";
import { lessonEdits } from "@/server/link-learn";

test("Merod's free reader learns rules from raw YouTube captions (no punctuation, numbers spoken as words)", () => {
  assert.equal(normalizeSpoken("set a five percent stop loss and risk a hundred dollars"), "set a 5% stop loss and risk $100");
  assert.equal(normalizeSpoken("take profit at twenty five percent"), "take profit at 25%");
  const captions = "[Music] hey guys welcome back so today i'm going to show you my exact strategy for solana what i do is i wait for a "
    + "three percent dip and then i buy and i always use a five percent stop loss you never want to trade without a stop loss "
    + "and then i take profit at ten percent and i usually put about fifty dollars per trade so that's the whole strategy "
    + "make sure you like and subscribe and i'll see you in the next one";
  const out = ruleReader("My Solana dip strategy", captions);
  assert.ok(out.lessons.length >= 2, JSON.stringify(out.lessons));
  const text = out.lessons.map((l) => l.rule).join(" ");
  assert.match(text, /3% dip/); assert.match(text, /5% stop loss/); assert.match(text, /10%/);
  const e = lessonEdits(out.lessons.map((l) => l.rule));
  assert.equal(e.stopLossPct, 5); assert.equal(e.takeProfitPct, 10);
  assert.ok(out.lessons.every((l) => l.confidence !== "high"), "never high confidence from the free reader");
  assert.ok(!/subscribe/.test(text), "no filler");
});

test("With no working AI key, Merod still learns a text with its own reader (no error)", async () => {
  const { newUser } = await import("./helpers");
  const { one, q } = await import("@/server/db");
  const { addText, processMaterial } = await import("@/server/learning/materials");
  const u = await newUser();
  const id = await addText(u, "Rules", "Always use a 4% stop loss. Take profit at 8%. Never buy coins under $100k liquidity.");
  await q("UPDATE training_materials SET status='queued' WHERE id=$1", [id]);
  await processMaterial(id);
  const m = (await one<any>("SELECT status, learned_by, status_detail, lessons FROM training_materials WHERE id=$1", [id]))!;
  assert.equal(m.status, "learned", m.status_detail);
  assert.ok(m.lessons.length >= 2);
});

test("Tomo's reader: indicators, timeframes, risk/reward, and warnings kept as 'Avoid' (never applied to bots)", () => {
  const captions = "so on the one hour chart i wait until the r s i is below thirty and the twenty ema is curling up then i buy salana "
    + "with a two percent stop loss and i aim for one to three risk reward take profit at six percent "
    + "a lot of people use a fifty percent stop loss which is crazy that is a terrible idea dont do that";
  const out = ruleReader("RSI scalping", captions);
  const text = out.lessons.map((l) => l.rule).join(" | ");
  assert.match(text, /RSI/); assert.match(text, /Solana/i); assert.match(text, /1:3/);
  assert.ok(out.lessons.some((l) => /^Avoid:.*50% stop loss/i.test(l.rule)), text);
  const e = lessonEdits(out.lessons.map((l) => l.rule));
  assert.equal(e.stopLossPct, 2, `the 50% warning must not become the stop-loss: ${JSON.stringify(e)}`);
  assert.equal(e.takeProfitPct, 6);
  assert.match(out.summary, /Risk\/reward: 1:3/);
});
