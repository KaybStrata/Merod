import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { handlePrompt } from "@/server/ai/interpret";

const Body = z.object({
  text: z.string().max(2000),
  conversationId: z.string().uuid().nullable().optional(),
  screenAssetId: z.string().uuid().nullable().optional(),
  /** "all" = every AI together: Tomo's rules, Claude and OpenAI side by side, and Auton thinking with all of them. */
  provider: z.enum(["anthropic", "openai", "merod", "auton", "all"]).optional(),
  model: z.string().max(60).optional(),
  /** Sent from Tomo (the Advisor): train Tomo on the links in the text. */
  momo: z.boolean().optional(),
  /** Paper or real money for trades and bots from this prompt (Talk composer switch). */
  book: z.enum(["paper", "live"]).optional(),
  /** Files attached in the prompt box (uploaded first via /api/ai/attachments). */
  attachmentIds: z.array(z.string().uuid()).max(10).optional(),
  /** The browser's IANA time zone, used when a prompt sets up a schedule without naming one. */
  tz: z.string().max(60).optional(),
  /** Typed on the AllSee page. */
  context: z.enum(["allsee"]).optional(),
  allseeInstance: z.number().int().min(1).max(1000).optional(),
});

export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`prompt:${u.id}`, 30, 60);
  const b = await parse(req, Body);
  if (b.provider === "all") { const { setAuton } = await import("@/server/auton/engine"); await setAuton(u.id, { brain: "all" }).catch(() => {}); }
  const r = await handlePrompt(u.id, { text: b.text, conversationId: b.conversationId ?? undefined, screenAssetId: b.screenAssetId, provider: b.provider === "auton" || b.provider === "all" ? undefined : b.provider, auton: b.provider === "auton", combine: b.provider === "all", model: b.model, book: b.book, attachmentIds: b.attachmentIds, tz: b.tz, momo: b.momo, context: b.context, allseeInstance: b.allseeInstance });
  return ok(r);
});

/** Vercel: allow slow AI / backtest / provider calls. */
export const maxDuration = 120;
