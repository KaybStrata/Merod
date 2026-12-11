import "@/lib/server-only-shim";
import { q } from "./db";

/**
 * Revamp everything (Talk mode's Revamp button): apply your current settings to everything that's running and run it now.
 *  • every AllSee tab that's on: re-pick its Top list, re-size loops, re-check every holding against the new targets;
 *  • auto trading (if on): one round now with its current settings (open trades checked against the new targets);
 *  • Auton (if on): its next round runs right away;
 *  • bots: running bots already use their latest settings on every tick, so they're just counted.
 * Nothing is sold at a loss (profit-only rule still applies everywhere).
 */
export async function revampEverything(userId: string) {
  const lines: string[] = [];
  const { listAllSees, withAllSee, revampAllSee } = await import("./allsee");
  const tabs: any[] = await listAllSees(userId).catch(() => []);
  const on = tabs.filter((t: any) => t.active || t.top);
  for (const t of on) {
    const line = await withAllSee(t.instance, () => revampAllSee(userId)).catch((e: any) => `couldn't revamp: ${e.message}`);
    const short = line.replace(/^Revamped with your new settings and ran it all again now\. /, "").replace(/ Nothing was sold at a loss to do this\./, "");
    lines.push(`${t.name}: ${short}`);
  }
  if (!on.length) lines.push("AllSee: no tab is on, so nothing to revamp there.");
  const { getSettings, runFor } = await import("./auto/engine");
  if ((await getSettings(userId)).enabled) {
    const r: any = await runFor(userId).catch((e: any) => ({ error: e.message }));
    lines.push(r?.error ? `Auto trading: couldn't run (${r.error}).` : "Auto trading: ran a round now with its current settings.");
  }
  const au = await q<any>("UPDATE auton_settings SET next_run_at=now() WHERE user_id=$1 AND active RETURNING user_id", [userId]).catch(() => []);
  if (au.length) lines.push("Auton: its next round runs right away.");
  const bots = await q<any>("SELECT count(*)::int AS n FROM trading_bots WHERE user_id=$1 AND status='running'", [userId]).catch(() => [{ n: 0 }]);
  if (bots[0]?.n) lines.push(`Bots: ${bots[0].n} running, already using their latest settings.`);
  return `Revamped everything that's on with your current settings:\n• ${lines.join("\n• ")}\nNothing was sold at a loss.`;
}
