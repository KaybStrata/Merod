import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { summarizeEverything } from "@/server/ai/everything";

/** GET ?minutes=<n>&focus=<words> → the plain-words summary of everything in Merod for that window. */
export const GET = route(async (req) => {
  const u = await requireUser();
  const sp = new URL(req.url).searchParams;
  const minutes = Math.max(1, Math.min(60 * 24 * 365, Number(sp.get("minutes")) || 1440));
  const focus = (sp.get("focus") ?? "").replace(/[^a-z\s-]/gi, " ").slice(0, 80);
  const text = await summarizeEverything(u.id, `${focus || "everything"} last ${minutes} min`);
  return ok({ text, at: new Date().toISOString() });
});
