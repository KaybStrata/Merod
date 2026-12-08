import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { switchProfile } from "@/server/profiles";

/** Switch this browser to another sub-account of your main login (or back to the main account). */
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ id: z.string().uuid() }));
  await switchProfile(u.sessionId, u.homeUserId, b.id);
  return ok({ switched: true });
});
