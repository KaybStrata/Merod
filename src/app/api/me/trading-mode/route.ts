import { z } from "zod";
import { requireUser, realMoneyStepUp } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { q } from "@/server/db";
import { HttpError } from "@/server/errors";

/**
 * The top-bar switch: your whole personal account trades with paper money or REAL money.
 * Live: 2FA code + a connected real account. For the owner, the same code also turns on the platform's real-money
 * switches (crypto, stocks, bots & AI) if they're off — one action, one code. Back to paper is instant, no code.
 */
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`mode:${u.id}`, 10, 300);
  const b = await parse(req, z.object({ mode: z.enum(["paper", "live"]), code: z.string().max(8).optional() }));
  const { audit } = await import("@/server/audit");
  if (b.mode === "paper") {
    await q("UPDATE users SET trading_mode='paper', updated_at=now() WHERE id=$1", [u.id]);
    await audit({ actorType: "user", actorId: u.id, userId: u.id, action: "trading_mode.paper" });
    return ok({ mode: "paper", changed: [] });
  }
  if (!(await realMoneyStepUp(u.id, b.code))) throw new HttpError(401, "Enter a fresh 6-digit code from Google Authenticator (each code works once). Turn on 2FA in Settings → Security if you haven't.");
  const { readiness } = await import("@/server/jump-in");
  const rd = await readiness(u.id);
  if (!rd.accounts.length) throw new HttpError(400, "Connect a real account first (Wallet & Funding: your Alpaca live account for stocks, an exchange or wallet for crypto). Without one, real trades have nowhere to go.");
  const changed: string[] = [];
  const need = ([["live_crypto_trading", rd.liveCrypto], ["live_brokerage_trading", rd.liveStocks], ["automated_real_money", rd.automatedRealMoney]] as const).filter(([, on]) => !on).map(([k]) => k);
  if (need.length) {
    if (u.role !== "super_admin") throw new HttpError(403, "Real-money trading isn't switched on for Merod yet. The platform owner has to turn it on first.");
    if (process.env.MEROD_ALLOW_LIVE_FLAGS !== "true") throw new HttpError(403, "Real money is locked on the server (MEROD_ALLOW_LIVE_FLAGS isn't set to true on Railway). Unlock it there, then flip this switch again.");
    const { setFlag } = await import("@/server/admin/service");
    for (const k of need) { await setFlag(u.id, k, true, "Top-bar real-money switch", b.code, true); changed.push(k); }
  }
  await q("UPDATE users SET trading_mode='live', updated_at=now() WHERE id=$1", [u.id]);
  await audit({ actorType: "user", actorId: u.id, userId: u.id, action: "trading_mode.live", data: { flagsTurnedOn: changed } });
  return ok({ mode: "live", changed, accounts: rd.accounts });
});
