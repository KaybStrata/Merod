import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { listProfiles, createProfile, renameProfile, removeProfile } from "@/server/profiles";

/** Sub-accounts of your main login. GET → list. POST { name, startingCash? } → new. PATCH { id, name } → rename. DELETE ?id= → remove. */
export const GET = route(async () => {
  const u = await requireUser();
  return ok({ profiles: await listProfiles(u.homeUserId, u.id), current: u.id, home: u.homeUserId });
});
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`profile-create:${u.homeUserId}`, 10, 3600);
  const b = await parse(req, z.object({ name: z.string().min(1).max(30), startingCash: z.number().min(0).max(10_000_000).optional() }));
  const id = await createProfile(u.homeUserId, b.name, b.startingCash ?? 100000);
  return ok({ id, profiles: await listProfiles(u.homeUserId, u.id) });
});
export const PATCH = route(async (req) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ id: z.string().uuid(), name: z.string().min(1).max(30) }));
  await renameProfile(u.homeUserId, b.id, b.name);
  return ok({ profiles: await listProfiles(u.homeUserId, u.id) });
});
export const DELETE = route(async (req) => {
  const u = await requireUser();
  const id = new URL(req.url).searchParams.get("id") ?? "";
  await removeProfile(u.homeUserId, id);
  return ok({ profiles: await listProfiles(u.homeUserId, u.id) });
});
