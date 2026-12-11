import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { revampBots } from "@/server/bots/runner";

/** POST → Revamp bots (all running ones, or { botIds }): re-check everything now with the current settings. */
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`bots-revamp:${u.id}`, 60, 3600);
  const b = await parse(req, z.object({ botIds: z.array(z.string().uuid()).max(500).optional() }));
  return ok(await revampBots(u.id, b.botIds));
});
