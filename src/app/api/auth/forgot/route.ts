import { z } from "zod";
import { headers } from "next/headers";
import { ok, parse, rateLimit, route } from "@/server/http";
import { requestReset } from "@/server/password-reset";

/** Forgot password: email a one-time reset link. Same answer whether or not the account exists. */
export const POST = route(async (req) => {
  const b = await parse(req, z.object({ email: z.string().email().max(200) }));
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  await rateLimit(`forgot:${ip}`, 10, 3600);
  await rateLimit(`forgot:${b.email.toLowerCase()}`, 4, 3600);
  await requestReset(b.email, ip, req.url).catch((e) => console.error("[auth] reset request failed", e?.message));
  // Whether this Merod can send email at all (server setup, not about any account).
  return ok({ sent: true, emailConfigured: !!process.env.RESEND_API_KEY });
});
