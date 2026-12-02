import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { bsPrice, parseExpiry, parseOptionText, ensureOption, settleExpired } from "@/server/options";
import { handlePrompt } from "@/server/ai/interpret";

test("options: Black-Scholes prices and put-call parity; expiry parsing", () => {
  const c = bsPrice(100, 100, 1, 0.2, "call", 0.05), p = bsPrice(100, 100, 1, 0.2, "put", 0.05);
  assert.ok(Math.abs(c - 10.45) < 0.05, `call ${c}`);
  assert.ok(Math.abs(c - p - (100 - 100 * Math.exp(-0.05))) < 0.01, "parity");
  const now = new Date(Date.UTC(2026, 11, 2, 12));
  assert.equal(parseExpiry("expiring jan 16", now).toISOString().slice(0, 10), "2027-01-16");
  assert.equal(parseExpiry("in 2 weeks", now).getUTCDay(), 5);
});

test("options: parse prompts", async () => {
  const a = (await parseOptionText("buy 2 SOL $200 calls expiring jan 16"))!;
  assert.equal(a.side, "buy"); assert.equal(a.right, "call"); assert.equal(a.strike, 200); assert.equal(a.qty, 2); assert.equal(a.underlying.toUpperCase(), "SOL");
  const b = (await parseOptionText("buy $500 of SOL puts 5% otm"))!;
  assert.equal(b.right, "put"); assert.equal(b.usd, 500); assert.equal(b.strikePct, 5);
  assert.equal(await parseOptionText("buy 2 SOL"), null);
});

test("options: prompt buys a paper contract; expired contracts settle at intrinsic value", async () => {
  const u = await newUser({ mode: "auto_within_limits" });
  const r: any = await handlePrompt(u, { text: "buy 1 SOL $230 call expiring next month", book: "paper" });
  assert.match(r.message.content, /Black-Scholes/);
  const pos = await one<any>("SELECT p.quantity, a.option_meta FROM positions p JOIN assets a ON a.id=p.asset_id WHERE p.user_id=$1 AND a.asset_class='option'", [u]);
  assert.ok(pos, `no option position: ${r.message.content}`);
  assert.equal(Number(pos.quantity), 1);
  // Expire it: deep in the money call settles at (S − K) × 100.
  const sol = (await one<any>("SELECT symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const a = await ensureOption("SOL", new Date(Date.now() + 40 * 86_400_000), "call", Math.max(1, Math.floor(Number(sol.last_price) / 2)));
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  await q("INSERT INTO positions (account_id, asset_id, user_id, quantity, avg_cost) VALUES ($1,$2,$3,2,1)", [acct.id, a.id, u]);
  await q("UPDATE assets SET option_meta = option_meta || jsonb_build_object('expiry', (now() - interval '1 hour')::text) WHERE id=$1", [a.id]);
  assert.ok((await settleExpired()) >= 1);
  const left = await one<any>("SELECT quantity FROM positions WHERE asset_id=$1 AND user_id=$2", [a.id, u]);
  assert.equal(Number(left?.quantity ?? 0), 0, "closed at expiry");
  const sold = await one<any>("SELECT avg_fill_price FROM orders WHERE asset_id=$1 AND user_id=$2 AND side='sell'", [a.id, u]);
  assert.ok(Math.abs(Number(sold!.avg_fill_price) - (Number(sol.last_price) - Number(a.option_meta.strike)) * 100) / Number(sold!.avg_fill_price) < 0.05, "intrinsic value");
});
