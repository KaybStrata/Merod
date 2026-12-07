import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { applyLearned } from "@/server/tomo-apply";

/** POST { id, target, on } → use a learned link/file in bots / Auton / a skill / Tomo's tips / every AI (or take it out). */
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ id: z.string().uuid(), target: z.enum(["bots", "auton", "skill", "tomo", "ai"]), on: z.boolean() }));
  return ok({ line: await applyLearned(u.id, b.id, b.target, b.on) });
});
export const maxDuration = 60;
