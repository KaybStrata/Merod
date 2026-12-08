"use client";
import { usePopSide } from "@/lib/usePopSide";
import { useState } from "react";
import { Wand2, Trash2, CalendarClock, Plus, Crosshair, Scale } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";
import { AutoModesBar } from "@/components/AutoModesBar";
import { SkillText } from "@/components/SkillText";
import { ScheduleTradeForm } from "@/components/ScheduleTradeForm";
import { Pencil } from "lucide-react";

/**
 * Skills button for the prompt box. Skills are standing instructions that change how Tomo, OpenAI, Claude, bots and
 * agents think, decide and execute (the text guides every AI answer and plan; stop-loss / take-profit / amounts /
 * never-buy / only-trade / max-per-trade / sell-in-profit are enforced by Merod itself). Also lists your schedules.
 */
export function SkillsMenu({ onInsert, compact, only }: { onInsert?: (text: string) => void; compact?: boolean; only?: "allsee" }) {
  const inAllSee = only === "allsee";
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const pop = usePopSide(open, 360);
  const [tab, setTab] = useState<"skills" | "points" | "rules" | "schedules">("skills");
  // Rules: what a new rule applies to.
  const [scope, setScope] = useState<"all" | "bots" | "bot" | "prompts">("all");
  const [scopeRef, setScopeRef] = useState("");
  const botsList = useApi<any>(open && tab === "rules" ? "/api/bots" : null);
  const [name, setName] = useState(""), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const [schedForm, setSchedForm] = useState<null | "new" | any>(null);
  const data = useApi<any>(open ? "/api/skills" : null);
  // AllSee's menu shows only AllSee's own skills / points / rules / schedules; the normal menu leaves those out.
  const all: any[] = (data.data?.skills ?? []).filter((s: any) => (s.scope === "allsee") === inAllSee);
  const schedules: any[] = (data.data?.schedules ?? []).filter((s: any) => /^\s*allsee:/i.test(String(s.prompt ?? "")) === inAllSee);
  const skills = all.filter((s) => (s.kind ?? "skill") === (tab === "points" ? "point" : tab === "rules" ? "rule" : "skill"));
  const activeCount = all.filter((s) => s.active && !s.expired).length;

  async function save() {
    if (text.trim().length < 3) return toast("Describe the skill first", "down");
    setBusy(true);
    try {
      if (tab === "rules" && scope === "bot" && !scopeRef) { setBusy(false); return toast("Pick which bot this rule is for", "down"); }
      const r: any = await api("/api/skills", { method: "POST", json: { name: name || undefined, instructions: text, kind: tab === "points" ? "point" : tab === "rules" ? "rule" : "skill", tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(inAllSee ? { scope: "allsee" } : tab === "rules" ? { scope, scopeRef: scope === "bot" ? scopeRef : undefined } : {}) } });
      toast(`${inAllSee ? "AllSee " : ""}${tab === "points" ? "point" : tab === "rules" ? "rule" : "skill"} “${r.skill.name}” is on${r.enforced?.length ? `. Merod enforces: ${r.enforced.join("; ")}` : ""}`, "up");
      setName(""); setText(""); data.refresh();
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  const toggle = (kind: "skill" | "schedule", id: string, active: boolean) => api("/api/skills", { method: "PATCH", json: { kind, id, active } }).then(() => data.refresh()).catch((e) => toast(e.message, "down"));
  const remove = (kind: "skill" | "schedule", id: string) => confirm(`Delete this ${kind}?`) && api(`/api/skills?kind=${kind}&id=${id}`, { method: "DELETE" }).then(() => data.refresh()).catch((e) => toast(e.message, "down"));
  const Switch = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
    <button onClick={onClick} aria-pressed={on} className={cx("relative h-4 w-7 shrink-0 rounded-full transition", on ? "bg-accent-2" : "bg-line-2")}><span className={cx("absolute top-0.5 size-3 rounded-full bg-bg transition", on ? "left-3.5" : "left-0.5")} /></button>
  );

  return (
    <div className="relative" ref={pop.ref}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={inAllSee ? "AllSee skills, points, rules and schedules (AllSee only)" : "Skills: standing instructions that change how Tomo, OpenAI, Claude, bots and agents think, decide and trade"}
        className={cx("flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px]", open ? "border-accent/50 text-accent-2" : "border-line text-muted hover:text-text", compact && "size-9 justify-center rounded-xl border-transparent px-0")}>
        <Wand2 className="size-3.5" />{!compact && <span>{inAllSee ? "AllSee skills" : "Skills"}</span>}{!compact && activeCount > 0 && <span className="rounded-full bg-accent-soft px-1.5 text-[10px] text-accent-2">{activeCount}</span>}
      </button>
      {open && (
        <div className={cx("absolute bottom-10 z-40 max-h-[min(72vh,640px)] w-[360px] max-w-[90vw] overflow-y-auto rounded-xl border border-line bg-panel p-2 shadow-2xl", pop.cls)}>
          {inAllSee ? (
            <div className="mb-2 rounded-lg border border-accent/40 bg-accent-soft/30 p-2 text-[11px] text-muted">
              <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-accent-2">AllSee only</div>
              Skills, points, rules and schedules here apply only to AllSee (its scans, buys, sells and this prompt box), never to your bots, agents or other trading.
            </div>
          ) : (
          <div className="mb-2 rounded-lg border border-teal-400/25 bg-teal-400/5 p-2">
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-teal-300">Auto skills · on for all bots</div>
            <AutoModesBar compact status />
          </div>
          )}
          <div className="mb-2 flex gap-1 text-[12px]">
            {(["skills", "points", "rules", "schedules"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={cx("flex items-center gap-1 rounded-md px-2 py-1 capitalize", tab === t ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>
                {t === "skills" ? <Wand2 className="size-3" /> : t === "points" ? <Crosshair className="size-3" /> : t === "rules" ? <Scale className="size-3" /> : <CalendarClock className="size-3" />}{t}{t === "schedules" && schedules.length ? ` ${schedules.length}` : ""}
              </button>
            ))}
            {all.some((s) => s.active) && (
              <button onClick={async () => {
                const on = all.filter((s) => s.active);
                if (!confirm(`Turn off all ${on.length} skills and points? Nothing is deleted; you can turn them back on any time.`)) return;
                try { await Promise.all(on.map((s) => api("/api/skills", { method: "PATCH", json: { kind: "skill", id: s.id, active: false } }))); toast(`Turned off ${on.length}`, "up"); data.refresh(); }
                catch (e: any) { toast(e.message, "down"); }
              }} className="ml-auto rounded-md border border-line px-1.5 py-0.5 text-[11px] text-muted hover:border-down/50 hover:text-down" title="Turn off every skill and point (nothing is deleted)">Turn all off</button>
            )}
            <button onClick={() => setOpen(false)} className={cx("px-1 text-faint hover:text-text", !all.some((s) => s.active) && "ml-auto")} aria-label="Close">✕</button>
          </div>
          {tab !== "schedules" ? (
            <>
              <p className="mb-2 text-[11px] text-muted">{inAllSee ? (tab === "rules" ? "AllSee rules are enforced by Merod on every AllSee buy and sell: never buy / only trade lists, max $ per buy, only sell in profit. e.g. “never buy BONK, max $200 per buy”. Or type “rule: …” in the AllSee box." : tab === "points" ? "AllSee points are instructions for right now, e.g. “only meme coins with rising volume today”. Add “for 2 hours” or “until Friday” to make one expire. Or type “point: …” in the AllSee box." : "AllSee skills shape how AllSee decides and trades. Merod enforces their never-buy / only-trade lists, max $ per buy and sell-in-profit on AllSee's orders only. Or type “skill: …” in the AllSee box.") : tab === "rules" ? "Rules are aimed at something specific: one bot, all bots, prompted trades, or everything (Tomo / Merod trading in general). Merod enforces their stop-loss, take-profit, $ per trade, never-buy / only-trade lists and max per trade only on what each rule targets. Type “rule for Dip buyer: stop loss 5%”, “rule for all bots: never buy BONK”, “rule for prompts: max $50 per trade” or “rule: …”." : tab === "points" ? "Points are specific instructions for right now, e.g. “focus on Solana coins with rising volume today” or “no new buys until Friday”. Add “for 2 hours”, “today” or “until Friday” to make one expire. Type “point: …” in the prompt box, or switch Send as → Point." : "Skills shape overall decision making: how Tomo, OpenAI and Claude think and plan. Merod enforces their stop-loss, take-profit, $ per trade, never-buy / only-trade lists, max per trade and sell-in-profit on every bot, agent and buy. Type “create a skill: …”, or switch Send as → Skill."}</p>
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {!data.data && <p className="text-[12px] text-faint">Loading…</p>}
                {data.data && !skills.length && <p className="text-[12px] text-faint">No {tab} yet.</p>}
                {skills.map((s) => (
                  <div key={s.id} className="flex items-start gap-2 rounded-lg border border-line/60 px-2 py-1.5">
                    <Switch on={s.active} onClick={() => toggle("skill", s.id, !s.active)} />
                    <SkillText s={s} onSaved={() => data.refresh()} title={<>{s.kind === "rule" && !inAllSee && <span className="mr-1 rounded bg-sky-400/15 px-1 text-[9.5px] font-semibold text-sky-300">{s.scope === "bot" ? (s.scope_name ?? "one bot") : s.scope === "bots" ? "all bots" : s.scope === "prompts" ? "prompts" : "everything"}</span>}{s.name}{s.expired ? <span className="ml-1 text-[10px] text-faint">(expired)</span> : s.expires_at ? <span className="ml-1 text-[10px] text-faint">until {new Date(s.expires_at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}</span> : null}</>} />
                    <button onClick={() => remove("skill", s.id)} className="text-faint hover:text-down" aria-label="Delete skill"><Trash2 className="size-3.5" /></button>
                  </div>
                ))}
              </div>
              <div className="mt-2 space-y-1.5 border-t border-line pt-2">
                {tab === "rules" && !inAllSee && (
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    <span className="text-muted">Applies to</span>
                    {([["all", "Everything"], ["bots", "All bots"], ["bot", "One bot"], ["prompts", "Prompted trades"]] as const).map(([k, l]) => (
                      <button key={k} onClick={() => setScope(k)} className={cx("rounded-md border px-1.5 py-0.5", scope === k ? "border-accent/60 bg-accent-soft text-accent-2" : "border-line text-muted hover:text-text")}>{l}</button>
                    ))}
                    {scope === "bot" && (
                      <select value={scopeRef} onChange={(e) => setScopeRef(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-bg-2 px-1.5 py-1 text-[12px]">
                        <option value="">Pick a bot…</option>
                        {(botsList.data?.bots ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name} ({b.status})</option>)}
                      </select>
                    )}
                  </div>
                )}
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder={tab === "points" ? "Name (optional), e.g. Today's focus" : "Name (optional), e.g. Safe meme trading"} className="w-full rounded-md border border-line bg-bg-2 px-2 py-1 text-[12px] outline-none focus:border-accent/60" />
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder={tab === "points" ? "e.g. Focus on Solana meme coins with rising volume today, and take profits early" : "e.g. Always use a 5% stop loss, only sell in profit, never buy BONK, max $25 per trade, prefer coins with rising volume"}
                  className="w-full resize-none rounded-md border border-line bg-bg-2 px-2 py-1 text-[12px] outline-none focus:border-accent/60" />
                <button onClick={save} disabled={busy} className="flex w-full items-center justify-center gap-1 rounded-md bg-grad py-1.5 text-[12px] font-semibold text-bg disabled:opacity-50"><Plus className="size-3.5" />{busy ? "Saving…" : tab === "points" ? "Add point" : tab === "rules" ? "Add rule" : "Add skill"}</button>
              </div>
            </>
          ) : (
            <>
              <p className="mb-2 text-[11px] text-muted">{inAllSee ? "AllSee schedules run on their own. Type one in the AllSee box, e.g. “every day at 9:30am turn on”, “every weekday at 4pm turn off”, “every 4 hours buy SOL $50”." : <>Schedules run on their own: a trade (“buy $50 of SOL every weekday at 9:30”) or any instruction you&apos;d type.</>}</p>
              {inAllSee ? null : schedForm ? <div className="mb-2"><ScheduleTradeForm edit={schedForm === "new" ? undefined : schedForm} onDone={() => { setSchedForm(null); data.refresh(); }} /></div>
                : <button onClick={() => setSchedForm("new")} className="mb-2 flex w-full items-center justify-center gap-1 rounded-md border border-accent/40 py-1.5 text-[12px] font-semibold text-accent-2 hover:bg-accent-soft"><Plus className="size-3.5" />Schedule a trade</button>}
              <div className="max-h-56 space-y-1 overflow-y-auto">
                {data.data && !schedules.length && <p className="text-[12px] text-faint">No schedules yet.</p>}
                {schedules.map((s) => (
                  <div key={s.id} className="flex items-start gap-2 rounded-lg border border-line/60 px-2 py-1.5">
                    <Switch on={s.active} onClick={() => toggle("schedule", s.id, !s.active)} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-accent-2">{s.label}</div>
                      <div className="line-clamp-2 text-[12px]">{s.prompt}</div>
                      <div className="text-[10.5px] text-faint">{s.active ? `Next: ${new Date(s.next_run_at).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "Paused"}{s.runs ? ` · ran ${s.runs}×` : ""}{s.last_result ? ` · last: ${String(s.last_result).slice(0, 80)}` : ""}</div>
                    </div>
                    {!inAllSee && <button onClick={() => setSchedForm(s)} className="text-faint hover:text-text" aria-label="Edit schedule" title="Edit"><Pencil className="size-3.5" /></button>}
                    <button onClick={() => remove("schedule", s.id)} className="text-faint hover:text-down" aria-label="Delete schedule"><Trash2 className="size-3.5" /></button>
                  </div>
                ))}
              </div>
              {onInsert && <button onClick={() => { onInsert(inAllSee ? "every day at 9:30am turn on" : "every day at 9am "); setOpen(false); }} className="mt-2 flex w-full items-center justify-center gap-1 rounded-md border border-line py-1.5 text-[12px] text-muted hover:text-text"><Plus className="size-3.5" />Or type a schedule in the prompt box</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
