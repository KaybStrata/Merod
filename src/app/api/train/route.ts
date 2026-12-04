import { requireUser } from "@/server/auth";
import { HttpError } from "@/server/errors";
import { ok, rateLimit, route } from "@/server/http";
import { one, q } from "@/server/db";

/**
 * Train tab (Talk's floating window): paste links (YouTube, articles, X posts, strategy pages…) and/or drop files,
 * pick what learns from them, and Merod reads everything, saves the lessons and applies them:
 *   everything  → every AI (Modo, ChatGPT, Claude, Momo) + all bots & AI bots + Auton
 *   bots        → all bots & AI bots       auton → Auton       momo → Momo (Advisor)       skill → a new skill
 *   pick        → only the bots / AIs you ticked
 * The read-back (what it learned + what it changed) is also posted to your Talk conversation by the chatbot.
 */
export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`train:${u.id}`, 30, 3600);
  let form: FormData;
  try { form = await req.formData(); } catch { throw new HttpError(400, "Send it as a form upload"); }
  const target = String(form.get("target") ?? "everything");
  const note = String(form.get("text") ?? "").slice(0, 8000);
  let picked: { kind: "bot" | "agent"; id: string; name: string }[] = [];
  try { picked = JSON.parse(String(form.get("targets") ?? "[]")).filter((t: any) => (t.kind === "bot" || t.kind === "agent") && typeof t.id === "string").slice(0, 200); } catch { /* none */ }
  if (target === "pick") {
    // Only your own bots / AIs.
    const ids = picked.map((t) => t.id);
    const mine = new Set((await q<any>("SELECT id::text AS id FROM trading_bots WHERE user_id=$1 AND id::text = ANY($2) UNION SELECT id::text FROM agents WHERE user_id=$1 AND id::text = ANY($2)", [u.id, ids])).map((r) => r.id));
    picked = picked.filter((t) => mine.has(t.id));
    if (!picked.length) throw new HttpError(400, "Tick at least one bot or AI to train");
  }

  const { addFile } = await import("@/server/learning/materials");
  const fileIds: string[] = [], errors: string[] = [];
  for (const f of form.getAll("files")) {
    if (typeof f === "string") continue;
    try { fileIds.push(await addFile(u.id, { name: f.name || "file", type: f.type, bytes: Buffer.from(await f.arrayBuffer()) })); }
    catch (e: any) { errors.push(`✗ ${f.name}: ${e.message}`); }
  }
  // Files already read by a Summary (preview) are reused instead of uploaded again.
  const reuse = String(form.get("materialIds") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 20);
  if (reuse.length) {
    const mine = await q<any>("SELECT id FROM training_materials WHERE user_id=$1 AND id = ANY($2::uuid[]) AND source_url IS NULL", [u.id, reuse]);
    fileIds.push(...mine.map((r) => r.id));
  }
  const { extractLinks, linkCommand, previewTraining } = await import("@/server/link-learn");
  const links = extractLinks(note);
  if (!links.length && !fileIds.length) throw new HttpError(400, errors.length ? errors.join(" · ") : "Paste a link (YouTube, article, post…) or drop a file to train on");
  // Summary: read everything and show what Train would do, without changing anything.
  if (String(form.get("mode") ?? "") === "preview") {
    const pv = await previewTraining(u.id, note, { materialIds: fileIds, target, targets: target === "pick" ? picked : undefined });
    return ok({ preview: { ...pv, failed: [...errors, ...pv.failed] }, fileIds: pv.materialIds.filter((id) => fileIds.includes(id)) });
  }
  // Train: anything read by the Summary goes live now.
  if (fileIds.length) await q("UPDATE training_materials SET active=true WHERE user_id=$1 AND id = ANY($2::uuid[])", [u.id, fileIds]);

  const words: Record<string, string> = {
    everything: "train everything — all bots and agents, auton and momo",
    bots: "train all bots and agents",
    auton: "train auton",
    momo: "momo study this",
    skill: "make it a skill",
    pick: "train",
  };
  const lk = await linkCommand(u.id, `${note}\n${words[target] ?? words.everything}`, { materialIds: fileIds, targets: target === "pick" ? picked : undefined, momo: target === "momo" || target === "everything" });
  const who = target === "pick" ? picked.map((t) => t.name).join(", ") : { everything: "everything (all AIs, bots, Auton and Momo)", bots: "all bots & AI bots", auton: "Auton", momo: "Momo", skill: "a new skill" }[target] ?? "everything";
  const summary = [`🎓 Training ${who}`, `Here's what I learned and what I'm saving and putting to work:`, "", lk?.summary ?? "Nothing could be read.", ...(errors.length ? ["", ...errors] : [])].join("\n");

  // The chatbot repeats it back in your Talk conversation.
  let convId = String(form.get("conversationId") ?? "") || null;
  if (convId && !(await one("SELECT 1 FROM ai_conversations WHERE id=$1 AND user_id=$2", [convId, u.id]))) convId = null;
  if (!convId) convId = (await one<{ id: string }>("INSERT INTO ai_conversations (user_id, title) VALUES ($1,$2) RETURNING id", [u.id, `Training: ${who}`.slice(0, 60)]))!.id;
  const asked = [`🎓 Train ${who} on:`, ...links.map((l) => `• ${l}`), ...(form.getAll("files").filter((f) => typeof f !== "string") as File[]).map((f) => `• 📎 ${f.name}`)].join("\n");
  await q("INSERT INTO trading_prompts (user_id, conversation_id, role, content) VALUES ($1,$2,'user',$3)", [u.id, convId, asked.slice(0, 4000)]);
  await q("INSERT INTO trading_prompts (user_id, conversation_id, role, content, ai_provider, ai_model, plan, status) VALUES ($1,$2,'assistant',$3,'merod','deterministic',$4,'executed')",
    [u.id, convId, summary, JSON.stringify({ type: "executed", detail: "Trained" })]);
  return ok({ summary, conversationId: convId, followUp: lk?.followUp ?? null });
});

export const maxDuration = 120;
