import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { HttpError } from "@/server/errors";
import { listAllSees, createAllSee, renameAllSee, removeAllSee } from "@/server/allsee";

/** Your AllSees (one per tab). POST { name? } → a new one. PATCH { instance, name } → rename. DELETE ?i= → remove (only when it holds nothing). */
export const GET = route(async () => ok({ list: await listAllSees((await requireUser()).id) }));
export const POST = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ name: z.string().max(40).nullable().optional() }));
  try { const instance = await createAllSee(u.id, b.name ?? null); return ok({ instance, list: await listAllSees(u.id) }); }
  catch (e: any) { throw new HttpError(400, e.message); }
});
export const PATCH = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ instance: z.number().int().min(1).max(1000), name: z.string().max(40) }));
  await renameAllSee(u.id, b.instance, b.name);
  return ok({ list: await listAllSees(u.id) });
});
export const DELETE = route(async (req) => {
  const u = await requireUser();
  const i = Number(new URL(req.url).searchParams.get("i"));
  try { await removeAllSee(u.id, i); } catch (e: any) { throw new HttpError(400, e.message); }
  return ok({ list: await listAllSees(u.id) });
});
