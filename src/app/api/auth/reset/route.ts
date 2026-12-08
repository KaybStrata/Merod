import { z } from "zod";
import { headers } from "next/headers";
import { ok, parse, rateLimit, route } from "@/server/http";
import { resetInfo, resetPassword } from "@/server/password-reset";

/** GET ?token= → is the link still good, and is a 2FA code needed. POST { token, password, code? } → set the new password. */
export const GET = route(async (req) => {
  const t = new URL(req.url).searchParams.get("token") ?? "";
  return ok(t.length >= 20 && t.length <= 200 ? await resetInfo(t) : { valid: false, needsCode: false });
});
export const POST = route(async (req) => {
  const b = await parse(req, z.object({ token: z.string().min(20).max(200), password: z.string().min(10).max(200), code: z.string().max(12).optional() }));
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  await rateLimit(`reset:${ip}`, 20, 3600);
  await resetPassword(b.token, b.password, b.code, ip);
  return ok({ done: true });
});
