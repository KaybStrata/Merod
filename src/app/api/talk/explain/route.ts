import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { explainNarration } from "@/server/talk/explain";

/** POST { text } → a plain-language explanation of one Talk announcement. */
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`talk-explain:${u.id}`, 120, 3600);
  const b = await parse(req, z.object({ text: z.string().min(1).max(2000) }));
  return ok(await explainNarration(u.id, b.text));
});
