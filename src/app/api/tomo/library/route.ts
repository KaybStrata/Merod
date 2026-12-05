import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { tomoLibrary } from "@/server/tomo-library";

/** GET → Tomo's Learned library: each link/file, what it teaches, who it was taught to and what happens from now on. */
export const GET = route(async () => {
  const u = await requireUser();
  const items = await tomoLibrary(u.id);
  return ok({ items, total: items.length, lessons: items.reduce((s, i) => s + i.teaches.length, 0), inUse: items.filter((i) => i.usable).length });
});
