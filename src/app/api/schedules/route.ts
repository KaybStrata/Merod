import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { HttpError } from "@/server/errors";
import { cleanSpec, createSchedule, updateSchedule } from "@/server/schedules";

const Spec = z.object({ kind: z.enum(["daily", "weekly", "interval", "once"]), hour: z.number().optional(), minute: z.number().optional(), weekdays: z.array(z.number()).max(7).optional(), everyMin: z.number().optional(), at: z.string().max(40).optional(), tz: z.string().max(60) });

/** Schedules tab: create a schedule (e.g. a scheduled trade) from the form. { prompt, spec } */
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ prompt: z.string().min(3).max(1000), spec: Spec }));
  try { return ok({ schedule: await createSchedule(u.id, b.prompt.trim(), cleanSpec(b.spec)) }); }
  catch (e: any) { throw new HttpError(400, e.message); }
});

/** Edit a schedule's prompt and/or timing. { id, prompt?, spec? } */
export const PATCH = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ id: z.string().uuid(), prompt: z.string().max(1000).optional(), spec: Spec.optional() }));
  try { return ok({ schedule: await updateSchedule(u.id, b.id, { prompt: b.prompt, spec: b.spec ? cleanSpec(b.spec) : undefined }) }); }
  catch (e: any) { throw new HttpError(400, e.message); }
});
