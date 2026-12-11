import { requireUser } from "@/server/auth";
import { ok, rateLimit, route } from "@/server/http";
import { revampEverything } from "@/server/revamp";

/** POST → Revamp: apply your current settings to everything that's on (every AllSee, auto trading, Auton) and run it now. */
export const POST = route(async () => {
  const u = await requireUser();
  await rateLimit(`revamp:${u.id}`, 20, 3600);
  return ok({ reply: await revampEverything(u.id) });
});
