import "@/lib/server-only-shim";
import { q } from "./db";
import { lessonEdits, planText, NOT_TICKERS } from "./link-learn";
import { fmtEdit } from "./ai/bulk-edit";

/**
 * Tomo's "Learned" library: every link and file Tomo studied — what it teaches, who it was taught to (bots, AI bots,
 * Auton, a skill, Tomo's tips, every AI) and what they'll do with it from now on.
 */
export async function tomoLibrary(userId: string, opts: { limit?: number } = {}) {
  const lim = Math.min(300, Math.max(1, opts.limit ?? 150));
  const [mats, trained, skills, auton] = await Promise.all([
    q<any>(`SELECT id, kind, title, source_url, status, status_detail, summary, lessons, symbols, tags, learned_by, active, applied_to, created_at, processed_at
              FROM training_materials WHERE user_id=$1 ORDER BY COALESCE(processed_at, created_at) DESC LIMIT $2`, [userId, lim]),
    q<any>(`SELECT t.material_id, count(*)::int AS n, (array_agg(b.name ORDER BY t.created_at DESC))[1:4] AS names,
                   count(*) FILTER (WHERE b.status='running')::int AS running
              FROM bot_training t JOIN trading_bots b ON b.id=t.bot_id WHERE t.user_id=$1 GROUP BY t.material_id`, [userId]).catch(() => []),
    q<any>("SELECT name, active FROM skills WHERE user_id=$1 AND name LIKE 'Learned:%'", [userId]).catch(() => []),
    q<any>("SELECT goals FROM auton_settings WHERE user_id=$1", [userId]).catch(() => []),
  ]);
  const byMat = new Map(trained.map((t: any) => [t.material_id, t]));
  const goals = String(auton[0]?.goals ?? "");
  return mats.map((m) => {
    const lessons: any[] = Array.isArray(m.lessons) ? m.lessons : [];
    const rules = lessons.map((l) => String(l.rule ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
    const ap = m.applied_to ?? {};
    const t: any = byMat.get(m.id);
    const title = String(m.title ?? "");
    const skill = ap.skill ?? skills.find((s: any) => String(s.name).slice(9).trim() && title.startsWith(String(s.name).slice(9).trim().replace(/…$/, "")))?.name ?? null;
    const toAuton = !!ap.auton || (title.length > 8 && goals.includes(title.slice(0, 60)));
    const toTomo = (m.tags ?? []).includes("momo") || (m.tags ?? []).includes("tomo");
    const usable = m.active && m.status !== "error" && rules.length > 0;

    const taughtTo: { label: string; detail?: string }[] = [];
    if (t && !rules.length) taughtTo.push({ label: `${t.n} bots linked`, detail: "nothing to apply yet: no rules were found in it" });
    else if (t) taughtTo.push({ label: `${t.n} bot${t.n === 1 ? "" : "s"}`, detail: `${(t.names ?? []).filter(Boolean).join(", ")}${t.n > 4 ? ` +${t.n - 4} more` : ""}${t.running < t.n ? ` · ${t.running} running` : ""}` });
    if (ap.agents) taughtTo.push({ label: `${ap.agents} AI bot${ap.agents === 1 ? "" : "s"}` });
    if (toAuton) taughtTo.push({ label: "Auton", detail: "uses it as a goal and lesson" });
    if (skill) taughtTo.push({ label: "Skill", detail: skill });
    if (toTomo) taughtTo.push({ label: "Tomo's tips" });
    if (m.active && m.status !== "error") taughtTo.push({ label: "Every AI", detail: "Tomo, ChatGPT, Claude, Auton read it when they answer and trade" });

    const edits = lessonEdits(rules);
    const syms: string[] = (ap.symbols ?? m.symbols ?? []).filter((x: string) => !NOT_TICKERS.has(String(x).toUpperCase())).slice(0, 8);
    const forward: string[] = [];
    if (!m.active) forward.push("Switched off: nothing uses it until you turn it back on.");
    else if (m.status === "error") forward.push(`Couldn't be read${m.status_detail ? ` (${String(m.status_detail).slice(0, 140)})` : ""}, so nothing uses it. Re-send the link or paste the text.`);
    else if (m.status === "queued" || m.status === "processing") forward.push("Still being read: lessons show up here in a moment.");
    else if (!rules.length) forward.push(m.kind === "youtube" ? "Only the video's title was available, so there are no rules to follow yet. Paste the transcript (⋯ → Show transcript) to teach it." : "No trading rules were found in it, so nothing changes because of it.");
    else {
      if (Object.keys(edits).length) forward.push(`Trades use these numbers: ${fmtEdit(edits)}${t ? ` (on the ${t.n} trained bot${t.n === 1 ? "" : "s"})` : ""}.`);
      if (syms.length) forward.push(`Focus on ${syms.join(", ")}.`);
      if (t || Object.keys(edits).length) forward.push(`A bot following it: ${planText({ syms: syms.slice(0, 1), dip: edits.dipPct ?? 3, tp: edits.takeProfitPct ?? 5, sl: edits.stopLossPct ?? null, amt: edits.amountUsd ?? null })}.`);
      for (const r of rules.slice(0, 4)) forward.push(`Follow: ${r.slice(0, 200)}`);
      if (toTomo) forward.push("Tomo turns it into tips when the market matches.");
      forward.push("New bots start out knowing it.");
    }
    return {
      id: m.id, kind: m.kind, title, url: m.source_url, status: m.status, active: m.active, usable,
      // Where it's in use right now (the Learned tab's "Use it in" switches).
      useIn: { bots: !!t, auton: toAuton, skill: !!skill, tomo: toTomo, ai: !!m.active && m.status !== "error" },
      by: m.learned_by?.startsWith("anthropic:") ? "Claude" : m.learned_by?.startsWith("openai:") ? "ChatGPT" : m.learned_by ? "Merod's free reader" : null,
      at: m.processed_at ?? m.created_at, summary: m.summary ?? null,
      teaches: lessons.slice(0, 12).map((l) => ({ title: String(l.title ?? ""), rule: String(l.rule ?? ""), kind: String(l.kind ?? "general"), confidence: l.confidence ?? null })),
      taughtTo, forward, symbols: syms,
    };
  });
}
