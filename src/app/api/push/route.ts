import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { one, q } from "@/server/db";
import { vapidKeys, saveSubscription, removeSubscription, sendPush, DEFAULT_PREFS } from "@/server/push";

/**
 * Lock-screen notifications. GET → the public key, your choices and how many devices get them.
 * POST { subscription, device } → this device gets them. DELETE { endpoint } → stop on this device.
 * PATCH { prefs } → which kinds. POST { test: true } → send a test now.
 */
export const GET = route(async () => {
  const u = await requireUser();
  const [k, row, n] = await Promise.all([vapidKeys(), one<any>("SELECT push_prefs FROM users WHERE id=$1", [u.id]), one<any>("SELECT count(*)::int AS n FROM push_subscriptions WHERE user_id=$1", [u.id])]);
  return ok({ publicKey: k.publicKey, prefs: { ...DEFAULT_PREFS, ...(row?.push_prefs ?? {}) }, devices: n?.n ?? 0 });
});
const Sub = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ subscription: Sub.optional(), device: z.string().max(120).optional(), test: z.boolean().optional() }));
  if (b.test) {
    await rateLimit(`push-test:${u.id}`, 10, 600);
    const sent = await sendPush(u.id, "system", "Merod notifications are on ✅", "This is how fills, profits and alerts will show on your lock screen.", "/", { force: true });
    return ok({ sent });
  }
  if (!b.subscription) return ok({ saved: false });
  await saveSubscription(u.id, b.subscription, b.device);
  return ok({ saved: true });
});
export const DELETE = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ endpoint: z.string().max(1000) }));
  await removeSubscription(u.id, b.endpoint);
  return ok({ removed: true });
});
export const PATCH = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ prefs: z.object({ trades: z.enum(["all", "real", "off"]).optional(), profits: z.boolean().optional(), alerts: z.boolean().optional(), bots: z.boolean().optional(), allsee: z.boolean().optional(), mimic: z.boolean().optional(), other: z.boolean().optional() }) }));
  const row = await one<any>("UPDATE users SET push_prefs = COALESCE(push_prefs,'{}'::jsonb) || $2::jsonb WHERE id=$1 RETURNING push_prefs", [u.id, JSON.stringify(b.prefs)]);
  void q;
  return ok({ prefs: { ...DEFAULT_PREFS, ...(row?.push_prefs ?? {}) } });
});
