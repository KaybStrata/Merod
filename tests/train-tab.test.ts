import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one } from "@/server/db";
import { addText } from "@/server/learning/materials";
import { linkCommand } from "@/server/link-learn";

test("Train tab: a file (no links) trains only the bot you picked and reads back what it learned", async () => {
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const sol = (await one<any>("SELECT id FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const mk = async (name: string) => (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params, asset_ids) VALUES ($1,$2,'dip_rebound_loop',$3,'running',true,'{"amount_usd":100,"take_profit_pct":2,"dip_pct":1}',$4) RETURNING id, name`, [u, name, acct.id, [sol.id]]))!;
  const picked = await mk("Picked bot"), other = await mk("Other bot");
  const id = await addText(u, "My SOL strategy notes", "Strategy for SOL: buy after a 3% dip, take profit at 6%, always use a 4% stop loss. Risk $50 per trade.");
  const r = await linkCommand(u, "train", { materialIds: [id], targets: [{ kind: "bot", id: picked.id, name: picked.name }] });
  assert.ok(r, "a file alone is enough");
  assert.match(r!.summary, /What I learned/);
  assert.match(r!.summary, /^⚙️ What I'm doing with it/, "what it does comes first");
  assert.match(r!.summary, /Trained 1 bot/);
  assert.doesNotMatch(r!.summary, /Coins\/stocks it talks about:.*\b(ALL|YOU|FOR|EVER|ZERO|AUTON|MOMO|TOMO)\b/, "no ordinary words as coins");
  assert.match(r!.summary, /My SOL strategy notes/);
  const p = (await one<any>("SELECT params FROM trading_bots WHERE id=$1", [picked.id]))!.params;
  const o = (await one<any>("SELECT params FROM trading_bots WHERE id=$1", [other.id]))!.params;
  assert.notDeepEqual(p, { amount_usd: 100, take_profit_pct: 2, dip_pct: 1 }, `picked bot trained: ${JSON.stringify(p)}\n${r!.summary}`);
  assert.deepEqual(o, { amount_usd: 100, take_profit_pct: 2, dip_pct: 1 }, "the bot you didn't pick is untouched");
});

test("AVIF pictures (like hq720.avif from YouTube) upload and are turned into PNG", async () => {
  const sharp = (await import("sharp")).default;
  const { addFile } = await import("@/server/learning/materials");
  const u = await newUser();
  const avif = await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 200, g: 20, b: 20 } } }).avif().toBuffer();
  const id = await addFile(u, { name: "hq720.avif", type: "image/avif", bytes: avif }, "chat");
  const row = (await one<any>("SELECT kind, mime, title FROM training_materials WHERE id=$1", [id]))!;
  assert.deepEqual({ kind: row.kind, mime: row.mime, title: row.title }, { kind: "image", mime: "image/png", title: "hq720.png" });
});

test("Train Summary: shows what it learned and what Train would change (before → after), without changing anything", async () => {
  const { previewTraining } = await import("@/server/link-learn");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const bot = (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params) VALUES ($1,'Loop A','dip_rebound_loop',$2,'running',true,'{"amount_usd":100,"take_profit_pct":2,"dip_pct":1}') RETURNING id, name`, [u, acct.id]))!;
  const id = await addText(u, "Swing notes", "Strategy: buy after a 3% dip, take profit at 6%, always use a 4% stop loss.");
  const pv = await previewTraining(u, "", { materialIds: [id], target: "pick", targets: [{ kind: "bot", id: bot.id, name: bot.name }] });
  assert.equal(pv.learned[0].title, "Swing notes");
  const pick = pv.actions.find((a) => /picked/.test(a.title))!;
  assert.match(pick.lines[0], /Loop A \(bot\): .*take-profit 2% → 6%/, pick.lines[0]);
  assert.match(pick.lines[0], /stop-loss none → 4%/);
  assert.deepEqual((await one<any>("SELECT params FROM trading_bots WHERE id=$1", [bot.id]))!.params, { amount_usd: 100, take_profit_pct: 2, dip_pct: 1 }, "nothing changed");
  assert.equal((await one<any>("SELECT active FROM training_materials WHERE id=$1", [id]))!.active, false, "not used by any AI until Train");
});

test("Tomo → Learned: each link shows what it teaches, who it was taught to, and what happens from now on", async () => {
  const { tomoLibrary } = await import("@/server/tomo-library");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const b = (await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params) VALUES ($1,'Lib bot','dip_rebound_loop',$2,'running',true,'{"amount_usd":100}') RETURNING id, name`, [u, acct.id]))!;
  const id = await addText(u, "Library SOL notes", "Strategy for SOL: buy after a 3% dip, take profit at 6%, always use a 4% stop loss.");
  await linkCommand(u, "train", { materialIds: [id], targets: [{ kind: "bot", id: b.id, name: b.name }] });
  const [item] = await tomoLibrary(u);
  assert.equal(item.title, "Library SOL notes");
  assert.ok(item.teaches.length > 0, "lists the lessons");
  assert.ok(item.taughtTo.some((t: any) => t.label === "1 bot" && /Lib bot/.test(t.detail ?? "")), JSON.stringify(item.taughtTo));
  assert.ok(item.taughtTo.some((t: any) => t.label === "Every AI"));
  assert.ok(item.forward.some((f: string) => /stop-loss 4%|4% stop/i.test(f)), item.forward.join("\n"));
  const ap = (await one<any>("SELECT applied_to FROM training_materials WHERE id=$1", [id]))!.applied_to;
  assert.equal(ap.bots, 1, "what it was taught to is recorded");
});

test("Learned → Use it in: switch a learned source on/off for bots, Auton, a skill, Tomo's tips and every AI", async () => {
  const { applyLearned } = await import("@/server/tomo-apply");
  const { tomoLibrary } = await import("@/server/tomo-library");
  const u = await newUser();
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  await one<any>(`INSERT INTO trading_bots (user_id, name, strategy_id, account_id, status, is_paper, params) VALUES ($1,'UseIn bot','dip_rebound_loop',$2,'running',true,'{"amount_usd":100}') RETURNING id`, [u, acct.id]);
  const id = await addText(u, "UseIn SOL notes", "Strategy for SOL: buy after a 3% dip, take profit at 6%, always use a 4% stop loss.");
  await linkCommand(u, "tips only", { materialIds: [id], momo: true });
  const use = async () => (await tomoLibrary(u)).find((x: any) => x.id === id)!.useIn;
  assert.equal((await use()).bots, false);
  await applyLearned(u, id, "bots", true); assert.equal((await use()).bots, true);
  await applyLearned(u, id, "auton", true); assert.equal((await use()).auton, true);
  await applyLearned(u, id, "skill", true); assert.equal((await use()).skill, true);
  await applyLearned(u, id, "bots", false); assert.equal((await use()).bots, false);
  await applyLearned(u, id, "auton", false); assert.equal((await use()).auton, false);
  await applyLearned(u, id, "tomo", false); assert.equal((await use()).tomo, false);
  await applyLearned(u, id, "ai", false); assert.equal((await use()).ai, false);
});
