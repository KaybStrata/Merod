import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

/**
 * Everything else happening in Merod since ?since=<ms> (the trade / bot / AI bot / Auton / auto / Mimic stream comes from
 * /api/live-stream): Tomo tips, alerts and notifications, e-wallet deposits, schedule runs, Map runs, lessons learned,
 * deposits and withdrawals, switches flipped, skills / points / rules changed, bots deleted. Used by Talk announcements.
 */
type A = { id: string; at: string; icon: string; text: string };
const money = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const safe = async <T,>(f: () => Promise<T>, d: T) => { try { return await f(); } catch { return d; } };
const AUDIT: Record<string, string> = {
  "bots.trading_on": "Bot trading switched ON", "bots.trading_off": "Bot trading switched OFF", "bot.delete": "A bot was deleted",
  "bot.pause_all": "All bots paused", "bot.resume_all": "Paused bots resumed", "bot.start": "A bot was started", "bot.pause": "A bot was paused", "bot.stop": "A bot was stopped",
  "bot.update": "A bot's settings were changed", "risk.update": "Risk settings changed", "emergency_stop": "Emergency stop engaged",
};

export const GET = route(async (req) => {
  const u = await requireUser();
  const sinceMs = Number(new URL(req.url).searchParams.get("since"));
  const since = new Date(Number.isFinite(sinceMs) && sinceMs > 0 ? Math.max(sinceMs, Date.now() - 86_400_000) : Date.now() - 60_000);
  const out: A[] = [];
  const add = (id: string, at: any, icon: string, text: string) => out.push({ id, at: new Date(at).toISOString(), icon, text });

  const [tips, notes, ew, sched, maps, learned, funding, audits, skills] = await Promise.all([
    safe(() => q<any>("SELECT id, created_at, title FROM advisor_tips WHERE user_id=$1 AND created_at > $2 ORDER BY id LIMIT 20", [u.id, since]), []),
    safe(() => q<any>("SELECT id, created_at, kind, title, body FROM notifications WHERE user_id=$1 AND created_at > $2 AND kind NOT IN ('fill','order','trade','bot','agent','advisor') ORDER BY id LIMIT 20", [u.id, since]), []),
    safe(() => q<any>("SELECT e.id, e.created_at, e.amount, e.kind, e.note, w.name FROM e_wallet_entries e JOIN e_wallets w ON w.id=e.wallet_id WHERE e.user_id=$1 AND e.created_at > $2 ORDER BY e.created_at LIMIT 20", [u.id, since]), []),
    safe(() => q<any>("SELECT id, last_run_at, label, prompt, last_result FROM prompt_schedules WHERE user_id=$1 AND last_run_at > $2 LIMIT 20", [u.id, since]), []),
    safe(() => q<any>("SELECT id, name, last_run FROM strategy_maps WHERE user_id=$1 AND last_run IS NOT NULL AND (last_run->>'at')::timestamptz > $2 LIMIT 10", [u.id, since]), []),
    safe(() => q<any>("SELECT id, processed_at, title, status, jsonb_array_length(lessons) AS n FROM training_materials WHERE user_id=$1 AND processed_at > $2 LIMIT 10", [u.id, since]), []),
    safe(() => q<any>("SELECT id, updated_at, direction, status, amount_usd FROM funding_requests WHERE user_id=$1 AND updated_at > $2 LIMIT 10", [u.id, since]), []),
    safe(() => q<any>("SELECT id, created_at, action, target FROM audit_logs WHERE user_id=$1 AND created_at > $2 AND action = ANY($3) ORDER BY id LIMIT 30", [u.id, since, Object.keys(AUDIT)]), []),
    safe(() => q<any>("SELECT id, updated_at, created_at, kind, name, active FROM skills WHERE user_id=$1 AND updated_at > $2 LIMIT 20", [u.id, since]), []),
  ]);
  for (const t of tips) add(`tip${t.id}`, t.created_at, "💡", `Tomo: ${t.title}`);
  for (const n of notes) add(`n${n.id}`, n.created_at, n.kind === "alert" ? "🔔" : "📨", `${n.title}${n.body ? ` — ${String(n.body).slice(0, 140)}` : ""}`);
  for (const e of ew) add(`ew${e.id}`, e.created_at, "🐷", `${Number(e.amount) >= 0 ? `${money(Number(e.amount))} channelled into` : `${money(Number(e.amount))} taken from`} e-wallet ${e.name}${e.note ? ` (${String(e.note).slice(0, 80)})` : ""}`);
  for (const s of sched) add(`sc${s.id}:${new Date(s.last_run_at).getTime()}`, s.last_run_at, "🗓️", `Schedule ran: “${String(s.label ?? s.prompt).slice(0, 60)}”${s.last_result ? ` → ${String(s.last_result).slice(0, 120)}` : ""}`);
  for (const m of maps) add(`map${m.id}:${m.last_run.at}`, m.last_run.at, "🗺️", `Map “${m.name}” ran: ${String(m.last_run.lines?.[0] ?? "done").slice(0, 120)}`);
  for (const l of learned) add(`lm${l.id}`, l.processed_at, "📚", l.status === "learned" ? `Learned ${l.n} lesson${l.n === 1 ? "" : "s"} from “${String(l.title).slice(0, 70)}”` : `Read “${String(l.title).slice(0, 70)}” (${l.status})`);
  for (const f of funding) add(`fd${f.id}:${new Date(f.updated_at).getTime()}`, f.updated_at, "🏦", `${f.direction === "withdrawal" ? "Withdrawal" : "Deposit"} of ${money(Number(f.amount_usd ?? 0))}: ${f.status}`);
  for (const a of audits) add(`au${a.id}`, a.created_at, "🎛️", AUDIT[a.action] ?? a.action);
  for (const s of skills) add(`sk${s.id}:${new Date(s.updated_at).getTime()}`, s.updated_at, "🪄", `${s.kind[0].toUpperCase() + s.kind.slice(1)} “${s.name}” ${new Date(s.created_at).getTime() > since.getTime() ? "added" : s.active ? "turned on / changed" : "turned off"}`);
  out.sort((a, b) => +new Date(a.at) - +new Date(b.at));
  return ok({ items: out, now: Date.now() });
});
