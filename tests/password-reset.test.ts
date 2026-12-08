import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { randomToken, sha256, verifyPassword } from "@/server/crypto";

test("Forgot password: one-time, expiring link sets a new password and signs out every session", async () => {
  const { requestReset, resetInfo, resetPassword } = await import("@/server/password-reset");
  const u = await newUser();
  const email = (await one<any>("SELECT email FROM users WHERE id=$1", [u]))!.email;
  // Unknown email: same quiet answer, nothing created.
  await requestReset("nobody-here@example.com", "1.2.3.4");
  await requestReset(email, "1.2.3.4");
  const rows = await q<any>("SELECT * FROM password_resets WHERE user_id=$1", [u]);
  assert.equal(rows.length, 1);
  assert.ok(!/[A-Za-z0-9_-]{40}/.test(rows[0].token_hash) || rows[0].token_hash.length === 64, "only a hash is stored");
  // Use a token we control (the real one only went out by email).
  const token = randomToken();
  await q("UPDATE password_resets SET token_hash=$2 WHERE id=$1", [rows[0].id, sha256(token)]);
  await q("INSERT INTO sessions (user_id, token_hash, mfa_passed, expires_at) VALUES ($1,$2,true, now() + interval '1 day')", [u, sha256(randomToken())]);
  assert.deepEqual(await resetInfo(token), { valid: true, needsCode: false });
  await assert.rejects(() => resetPassword(token, "short", undefined, "1.2.3.4"), /10 characters/);
  await resetPassword(token, "a-brand-new-password-123", undefined, "1.2.3.4");
  const after = (await one<any>("SELECT password_hash FROM users WHERE id=$1", [u]))!;
  assert.ok(verifyPassword("a-brand-new-password-123", after.password_hash), "new password works");
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM sessions WHERE user_id=$1", [u]))!.n, 0, "signed out everywhere");
  // The link works once.
  await assert.rejects(() => resetPassword(token, "another-password-456", undefined, "1.2.3.4"), /expired or was already used/);
  assert.equal((await resetInfo(token)).valid, false);
  // An expired link is refused.
  const t2 = randomToken();
  await q("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1,$2, now() - interval '1 minute')", [u, sha256(t2)]);
  await assert.rejects(() => resetPassword(t2, "another-password-456", undefined, "1.2.3.4"), /expired/);
});
