import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { HttpError } from "@/server/errors";
import { one, q } from "@/server/db";

type Ctx = { params: Promise<{ id: string }> };

/** GET → every link this bot was trained on. POST { text } → train it with more links (any number, also while it runs). */
export const GET = route<Ctx>(async (_req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  if (!(await one("SELECT 1 FROM trading_bots WHERE id=$1 AND user_id=$2", [id, u.id]))) throw new HttpError(404, "Bot not found");
  const links = await q<any>(`SELECT m.id, m.title, m.source_url, m.kind, m.status, jsonb_array_length(m.lessons) AS lessons, t.created_at
                                FROM bot_training t JOIN training_materials m ON m.id=t.material_id WHERE t.bot_id=$1 ORDER BY t.created_at DESC`, [id]);
  return ok({ links });
});

export const POST = route<Ctx>(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  await rateLimit(`bot-train:${u.id}`, 30, 3600);
  const b = await parse(req, z.object({ text: z.string().min(4).max(20_000) }));
  if (!(await one("SELECT 1 FROM trading_bots WHERE id=$1 AND user_id=$2", [id, u.id]))) throw new HttpError(404, "Bot not found");
  const { trainBotWithLinks } = await import("@/server/link-learn");
  try { return ok(await trainBotWithLinks(u.id, id, b.text)); }
  catch (e: any) { throw new HttpError(400, e.message); }
});
export const maxDuration = 300;

/** DELETE ?material=<id> → stop using one link for this bot. */
export const DELETE = route<Ctx>(async (req, { params }) => {
  const u = await requireUser();
  const { id } = await params;
  const m = new URL(req.url).searchParams.get("material") ?? "";
  await q("DELETE FROM bot_training WHERE bot_id=$1 AND material_id::text=$2 AND user_id=$3", [id, m, u.id]);
  return ok({ ok: true });
});
