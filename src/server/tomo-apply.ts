import "@/lib/server-only-shim";
import { one, q } from "./db";
import { HttpError } from "./errors";

/**
 * Learned tab → "Use it in": send one learned link/file to a part of Merod, or take it back out.
 *   bots  → every bot learns it (its numbers change their settings; new bots start out knowing it)
 *   auton → Auton takes it as a goal and lesson
 *   skill → a skill is made from its rules (Merod enforces them)
 *   tomo  → Tomo turns it into tips
 *   ai    → every AI (Claude, ChatGPT, Tomo, Auton) reads it when it answers and plans trades
 */
export type ApplyTarget = "bots" | "auton" | "skill" | "tomo" | "ai";

export async function applyLearned(userId: string, id: string, target: ApplyTarget, on: boolean): Promise<string> {
  const m = await one<any>("SELECT id, title, status, lessons, tags, active FROM training_materials WHERE id=$1 AND user_id=$2", [id, userId]);
  if (!m) throw new HttpError(404, "Not found");
  const title = String(m.title ?? "this source");
  const rules = (m.lessons ?? []).filter((l: any) => l?.rule).length;
  if (on && target !== "ai" && target !== "tomo" && !rules) throw new HttpError(400, `“${title.slice(0, 60)}” has no rules to apply yet (paste the transcript to teach it first)`);
  const { linkCommand } = await import("./link-learn");
  const first = (s?: string) => String(s ?? "").split("\n").find((l) => /^•/.test(l.trim()))?.replace(/^\s*•\s*/, "") ?? "Done.";

  if (target === "ai") {
    await q("UPDATE training_materials SET active=$3 WHERE id=$1 AND user_id=$2", [id, userId, on]);
    return on ? "Every AI reads it again when it answers and plans trades." : "Switched off: no AI uses it now (and it's skipped everywhere else too).";
  }
  if (target === "tomo") {
    await q(`UPDATE training_materials SET tags = (SELECT COALESCE(array_agg(DISTINCT t), '{}') FROM unnest(${on ? "tags || ARRAY['momo']" : "array_remove(array_remove(tags, 'momo'), 'tomo')"}) t) WHERE id=$1`, [id]);
    return on ? "Tomo will turn it into tips (Tips tab)." : "Tomo won't give tips from it any more.";
  }
  if (target === "bots") {
    if (!on) {
      const n = (await q<any>("DELETE FROM bot_training WHERE material_id=$1 AND user_id=$2 RETURNING 1", [id, userId])).length;
      return `Unlinked from ${n} bot${n === 1 ? "" : "s"}. Settings it already changed stay as they are (change them on the bot or with a skill).`;
    }
    const r = await linkCommand(userId, "train all my bots on it", { materialIds: [id] });
    return first(r?.summary);
  }
  if (target === "auton") {
    if (!on) {
      const s = await one<any>("SELECT goals FROM auton_settings WHERE user_id=$1", [userId]);
      const goals = String(s?.goals ?? "").split("\n").filter((l) => !(l.startsWith("Learned from") && l.includes(title.slice(0, 40)))).join("\n");
      await q("UPDATE auton_settings SET goals=$2 WHERE user_id=$1", [userId, goals]);
      await q("UPDATE training_materials SET applied_to = applied_to - 'auton' WHERE id=$1", [id]);
      return "Auton no longer uses it as a goal.";
    }
    const r = await linkCommand(userId, "train auton on it", { materialIds: [id] });
    return first(r?.summary);
  }
  // skill
  if (!on) {
    const n = (await q<any>("UPDATE skills SET active=false WHERE user_id=$1 AND name LIKE $2 AND active RETURNING 1", [userId, `Learned: ${title.slice(0, 40)}%`])).length;
    await q("UPDATE training_materials SET applied_to = applied_to - 'skill' WHERE id=$1", [id]);
    return n ? "Its skill is switched off." : "No skill from it was on.";
  }
  const r = await linkCommand(userId, "make a skill from it", { materialIds: [id] });
  return first(r?.summary);
}
