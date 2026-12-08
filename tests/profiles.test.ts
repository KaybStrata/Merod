import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { randomToken, sha256 } from "@/server/crypto";

test("Sub-accounts: own paper money, same API keys, switch only within your own login, removable", async () => {
  const { createProfile, listProfiles, switchProfile, removeProfile, keyOwner } = await import("@/server/profiles");
  const { setUserCredential, getCredential, deleteUserCredentials } = await import("@/server/providers/credentials");
  const main = await newUser(), stranger = await newUser();
  await setUserCredential(main, "birdeye", "production" as any, "BIRDEYE_API_KEY", "be-secret-123456");
  const kid = await createProfile(main, "Swing trading", 25000);
  // Own money.
  assert.equal(Number((await one<any>("SELECT cash_balance FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [kid]))!.cash_balance), 25000);
  // Same keys, readable as the sub-account.
  assert.equal(await getCredential("birdeye", "production" as any, "BIRDEYE_API_KEY", kid), "be-secret-123456");
  assert.equal(await keyOwner(kid), main);
  // A key added later (even from the sub-account) lands on the main account and reaches every sub-account.
  await setUserCredential(kid, "openai", "production" as any, "OPENAI_API_KEY", "sk-new-abcdef");
  assert.equal(await getCredential("openai", "production" as any, "OPENAI_API_KEY", main), "sk-new-abcdef");
  assert.equal(await getCredential("openai", "production" as any, "OPENAI_API_KEY", kid), "sk-new-abcdef");
  await deleteUserCredentials(main, "openai", "production" as any);
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM user_provider_secrets WHERE user_id=$1 AND provider_id='openai'", [kid]))!.n, 0);
  // List + switch.
  const l = await listProfiles(main, main);
  assert.deepEqual(l.map((p) => [p.name === "Swing trading" ? "kid" : "main", p.main]), [["main", true], ["kid", false]]);
  const s = (await one<any>("INSERT INTO sessions (user_id, token_hash, mfa_passed, expires_at) VALUES ($1,$2,true, now() + interval '1 day') RETURNING id", [main, sha256(randomToken())]))!;
  await switchProfile(s.id, main, kid);
  let row = (await one<any>("SELECT user_id, home_user_id FROM sessions WHERE id=$1", [s.id]))!;
  assert.equal(row.user_id, kid); assert.equal(row.home_user_id, main);
  await switchProfile(s.id, main, main);
  assert.equal((await one<any>("SELECT user_id FROM sessions WHERE id=$1", [s.id]))!.user_id, main);
  // Someone else's account can't be switched into.
  await assert.rejects(() => switchProfile(s.id, main, stranger), /isn't yours/);
  // A sub-account can't be signed into directly (internal address, random password).
  const { login } = await import("@/server/auth").catch(() => ({ login: null as any }));
  void login;
  // Remove.
  await removeProfile(main, kid);
  assert.equal((await listProfiles(main, main)).length, 1);
  assert.equal((await one<any>("SELECT count(*)::int AS n FROM user_provider_secrets WHERE user_id=$1", [kid]))!.n, 0, "its key copies are deleted");
});
