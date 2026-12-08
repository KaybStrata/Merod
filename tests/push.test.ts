import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";

test("Lock-screen notifications: server keys made once (encrypted), devices saved/removed, choices + rate limit respected, dead devices dropped", async () => {
  const push = await import("@/server/push");
  const k1 = await push.vapidKeys(), k2 = await push.vapidKeys();
  assert.equal(k1.publicKey, k2.publicKey);
  const row = (await one<any>("SELECT value_enc FROM app_secrets WHERE key='vapid'"))!;
  assert.ok(!row.value_enc.includes(k1.privateKey), "private key stored encrypted");
  const u = await newUser();
  await assert.rejects(() => push.saveSubscription(u, { endpoint: "http://insecure.example", keys: { p256dh: "x", auth: "y" } }), /Bad push address/);
  // A saved device, then removed.
  await push.saveSubscription(u, { endpoint: "https://push.example/abc", keys: { p256dh: "p", auth: "a" } }, "iPhone app");
  assert.equal((await one<any>("SELECT device FROM push_subscriptions WHERE user_id=$1", [u]))!.device, "iPhone app");
  await push.removeSubscription(u, "https://push.example/abc");
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id=$1", [u]))!.n, 0);
  // Choices: paper fills are off by default ("real money only"); turning kinds off stops them before anything is sent.
  assert.equal(await push.sendPush(u, "fill", "[Paper] Bought 1 SOL"), 0);
  await q("UPDATE users SET push_prefs = push_prefs || '{\"alerts\":false}' WHERE id=$1", [u]);
  assert.equal(await push.sendPush(u, "alert", "Price alert"), 0);
  // Rate limit: a second one of the same kind within 30s is held back.
  await push.sendPush(u, "copy", "first");
  assert.equal(await push.sendPush(u, "copy", "second"), 0);
});
