import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { renameThing, RENAME_KINDS } from "@/server/rename";

/** POST { kind, id, name } → rename one of your things (bot, agent, tab, AllSee tab, sub-account, e-wallet, …). */
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`rename:${u.id}`, 120, 600);
  const b = await parse(req, z.object({ kind: z.enum(RENAME_KINDS), id: z.string().min(1).max(64), name: z.string().min(1).max(120) }));
  return ok(await renameThing(u.id, u.homeUserId ?? u.id, b.kind, b.id, b.name));
});
