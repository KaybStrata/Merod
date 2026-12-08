import "@/lib/server-only-shim";
import { one, q } from "./db";
import { HttpError } from "./errors";
import { audit } from "./audit";
import { decrypt, encrypt, randomToken } from "./crypto";

/**
 * Sub-accounts ("profiles"), like Netflix profiles: one Merod login, several traders. Each profile is its own user
 * underneath (its own paper account, bots, AllSee, Mimic, P&L, e-wallets), so nothing mixes. A profile can't be signed
 * into on its own (no usable password); you switch to it from the main login. It uses the main account's API keys
 * (kept as its own encrypted copy, re-synced whenever keys change) and the main account's 2FA.
 */
const MAX = 8;
const COLORS = ["#d6b37a", "#5eead4", "#f472b6", "#60a5fa", "#a78bfa", "#fb923c", "#4ade80", "#f87171"];

export async function listProfiles(homeId: string, currentId: string) {
  const rows = await q<any>(`SELECT u.id, u.profile_name, u.profile_color, u.parent_user_id, p.display_name, u.created_at,
      (SELECT COALESCE(SUM(cash_balance),0) FROM trading_accounts t WHERE t.user_id=u.id AND t.kind='paper') AS cash
    FROM users u JOIN user_profiles p ON p.user_id=u.id
    WHERE (u.id=$1 OR u.parent_user_id=$1) AND u.status='active' ORDER BY (u.id=$1) DESC, u.created_at`, [homeId]);
  return rows.map((r, i) => ({ id: r.id, name: r.parent_user_id ? (r.profile_name || r.display_name) : (r.display_name || "Main"), main: !r.parent_user_id,
    color: r.profile_color || COLORS[i % COLORS.length], current: r.id === currentId, cash: Number(r.cash) }));
}

export async function createProfile(homeId: string, name: string, startingCash = 100000) {
  const home = await one<any>("SELECT id, parent_user_id FROM users WHERE id=$1", [homeId]);
  if (!home || home.parent_user_id) throw new HttpError(400, "Sub-accounts are made from the main account.");
  const n = Number((await one<any>("SELECT count(*)::int AS n FROM users WHERE parent_user_id=$1 AND status='active'", [homeId]))?.n ?? 0);
  if (n >= MAX) throw new HttpError(400, `You can have up to ${MAX} sub-accounts.`);
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 30);
  if (clean.length < 1) throw new HttpError(400, "Give the sub-account a name.");
  const { createUser } = await import("./auth");
  const handle = `p_${randomToken(6).replace(/[^a-z0-9]/gi, "").slice(0, 10).toLowerCase() || "x"}${n}`.slice(0, 20);
  // Internal address + random password: nobody can sign into a profile directly.
  const id = await createUser(`profile-${randomToken(9).toLowerCase().replace(/[^a-z0-9]/g, "")}@profiles.merod.internal`, randomToken(32), handle, clean, "user");
  await q("UPDATE users SET parent_user_id=$2, profile_name=$3, profile_color=$4, trading_mode='paper' WHERE id=$1", [id, homeId, clean, COLORS[(n + 1) % COLORS.length]]);
  const cash = Math.max(0, Math.min(10_000_000, Math.round(startingCash)));
  await q("UPDATE trading_accounts SET cash_balance=$2, metadata=jsonb_set(COALESCE(metadata,'{}'), '{starting_balance}', to_jsonb($2::numeric)) WHERE user_id=$1 AND kind='paper'", [id, cash]);
  await syncProfileKeys(homeId);
  await audit({ actorType: "user", actorId: homeId, userId: homeId, action: "profile.create", target: id, data: { name: clean } });
  return id;
}

/** Switch this session to a profile (or back to the main account). Only profiles of the same main login. */
export async function switchProfile(sessionId: string, homeId: string, targetId: string) {
  const t = await one<any>("SELECT id FROM users WHERE id=$1 AND status='active' AND (id=$2 OR parent_user_id=$2)", [targetId, homeId]);
  if (!t) throw new HttpError(404, "That sub-account isn't yours.");
  await q("UPDATE sessions SET user_id=$2, home_user_id=$3 WHERE id=$1", [sessionId, targetId, homeId]);
  await audit({ actorType: "user", actorId: homeId, userId: homeId, action: "profile.switch", target: targetId });
}

export async function renameProfile(homeId: string, id: string, name: string) {
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 30);
  if (!clean) throw new HttpError(400, "Give it a name.");
  if (id === homeId) { await q("UPDATE user_profiles SET display_name=$2 WHERE user_id=$1", [id, clean]); return; }
  const r = await q("UPDATE users SET profile_name=$3 WHERE id=$1 AND parent_user_id=$2 RETURNING id", [id, homeId, clean]);
  if (!r.length) throw new HttpError(404, "Not found");
  await q("UPDATE user_profiles SET display_name=$2 WHERE user_id=$1", [id, clean]);
}

/** Remove a sub-account: it's switched off (its history is kept for your records); bots and AllSee stop. */
export async function removeProfile(homeId: string, id: string) {
  if (id === homeId) throw new HttpError(400, "The main account can't be removed here.");
  const r = await q("UPDATE users SET status='closed' WHERE id=$1 AND parent_user_id=$2 RETURNING id", [id, homeId]);
  if (!r.length) throw new HttpError(404, "Not found");
  await q("UPDATE trading_bots SET status='paused' WHERE user_id=$1 AND status='running'", [id]).catch(() => null);
  await q("UPDATE allsee_settings SET active=false, top20_active=false WHERE user_id=$1", [id]).catch(() => null);
  await q("DELETE FROM sessions WHERE user_id=$1", [id]);
  await q("DELETE FROM user_provider_secrets WHERE user_id=$1", [id]);
  await audit({ actorType: "user", actorId: homeId, userId: homeId, action: "profile.remove", target: id });
}

/** The account whose API keys count: a profile's main account, else itself. */
export async function keyOwner(userId: string) {
  return (await one<{ o: string }>("SELECT COALESCE(parent_user_id, id) AS o FROM users WHERE id=$1", [userId]))?.o ?? userId;
}

/** Give every profile of this main account the same API keys (each its own encrypted copy, so lookups work unchanged). */
export async function syncProfileKeys(homeId: string) {
  const kids = await q<any>("SELECT id FROM users WHERE parent_user_id=$1 AND status='active'", [homeId]);
  if (!kids.length) return 0;
  const rows = await q<any>("SELECT provider_id, environment, name, ciphertext, last4, status, last_error, tested_at FROM user_provider_secrets WHERE user_id=$1", [homeId]);
  const aad = (u: string, p: string, e: string, n: string) => `user:${u}:provider:${p}:${e}:${n}`;
  for (const k of kids) {
    await q("DELETE FROM user_provider_secrets WHERE user_id=$1", [k.id]);
    for (const r of rows) {
      let plain: string;
      try { plain = decrypt(r.ciphertext, aad(homeId, r.provider_id, r.environment, r.name)); } catch { continue; }
      await q(`INSERT INTO user_provider_secrets (user_id, provider_id, environment, name, ciphertext, last4, status, last_error, tested_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT (user_id, provider_id, environment, name) DO NOTHING`,
        [k.id, r.provider_id, r.environment, r.name, encrypt(plain, aad(k.id, r.provider_id, r.environment, r.name)), r.last4, r.status, r.last_error, r.tested_at]);
    }
  }
  return kids.length;
}
