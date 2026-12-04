import { z } from "zod";
import { requireAdmin, verifyStepUp, realMoneyNoCode } from "@/server/auth";
import { HttpError } from "@/server/errors";
import { ok, parse, rateLimit, route } from "@/server/http";
import { listFlags, setFlag } from "@/server/admin/service";

export const GET = route(async () => {
  await requireAdmin();
  return ok({ flags: await listFlags() });
});

/** Toggle a feature flag. Approval-gated flags need a reference + 2FA; real-money flags also need MEROD_ALLOW_LIVE_FLAGS=true. */
export const POST = route(async (req) => {
  const admin = await requireAdmin();
  await rateLimit(`flags:${admin.id}`, 20, 300);
  const b = await parse(req, z.object({ key: z.string().max(60).optional(), keys: z.array(z.string().max(60)).max(10).optional(), enabled: z.boolean(), approvalReference: z.string().max(200).optional(), code: z.string().max(8).optional() }));
  const keys = b.keys ?? (b.key ? [b.key] : []);
  if (!keys.length) throw new HttpError(400, "Which switch?");
  // Several switches with one 2FA code: check the code once, then flip each.
  let verified = false;
  // Owner with "real money without a code": the real-money switches flip without a code (other switches still need one).
  const REAL = new Set(["live_crypto_trading", "live_brokerage_trading", "automated_real_money"]);
  if (b.enabled && keys.every((k) => REAL.has(k)) && (await realMoneyNoCode(admin.id))) verified = true;
  if (!verified && b.enabled && keys.length > 1) {
    if (!(await verifyStepUp(admin.id, b.code))) throw new HttpError(403, "Valid 2FA code required. Enable two-factor authentication in Settings → Security first.");
    verified = true;
  }
  for (const k of keys) await setFlag(admin.id, k, b.enabled, b.approvalReference, b.code, verified);
  return ok({ ok: true });
});
