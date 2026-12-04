import { z } from "zod";
import { requireUser, verifyStepUp } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { one, q } from "@/server/db";
import { HttpError } from "@/server/errors";

/**
 * Owner-only setting: use real money (Jump in, the Real money switch, the Paper ⇄ Real switch) without a 2FA code.
 * Turning it ON needs one valid code, so a stolen session can't switch it on. OFF is instant.
 * Withdrawals, bank links, withdrawal addresses, wallet keys and email/password changes still always ask for a code.
 */
export const GET = route(async () => {
  const u = await requireUser();
  const r = await one<any>("SELECT real_money_no_code, totp_enabled FROM users WHERE id=$1", [u.id]);
  return ok({ owner: u.role === "super_admin", on: u.role === "super_admin" && !!r?.real_money_no_code && !!r?.totp_enabled, twoFactor: !!r?.totp_enabled });
});

export const POST = route(async (req) => {
  const u = await requireUser();
  if (u.role !== "super_admin") throw new HttpError(403, "Only the owner's personal account can skip the 2FA code for real money.");
  await rateLimit(`rmcode:${u.id}`, 10, 300);
  const b = await parse(req, z.object({ on: z.boolean(), code: z.string().max(8).optional() }));
  if (b.on && !(await verifyStepUp(u.id, b.code))) throw new HttpError(401, "Enter a fresh 6-digit code from Google Authenticator to turn this on.");
  await q("UPDATE users SET real_money_no_code=$2, updated_at=now() WHERE id=$1", [u.id, b.on]);
  const { audit } = await import("@/server/audit");
  await audit({ actorType: "user", actorId: u.id, userId: u.id, action: b.on ? "real_money_no_code.on" : "real_money_no_code.off" });
  return ok({ on: b.on });
});
