"use client";
import { CheckCircle2, Megaphone, Sparkles, Info, Loader2, TrendingUp, TrendingDown } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { PlanCard } from "@/components/shell/PlanCard";
import { cx } from "@/components/ui";
import { MerodAvatar } from "./Digest";
import { Widget, knownWidgets } from "./widgets/Widgets";
import { AutoModesBar } from "@/components/AutoModesBar";

/** Reply types that get an action card (Approve / Dismiss etc.). app_action = settings and on/off changes from the prompt. */
const PLAN_TYPES = new Set(["order", "bot", "mimic", "confirm_action", "executed", "alert", "clarify", "app_action", "wallet_pick"]);
const STEPS = ["Preview", "Risk checks", "Approval", "Route", "Reconcile"];

/** Conversation thread: user bubbles on the right, Merod replies with text + typed widgets. Plans render via the existing PlanCard. */
export function TalkThread({ messages, onSend, onDone, allowed }: { messages: any[]; onSend: (t: string) => void; onDone: () => void; allowed?: string[] }) {
  return (
    <div className="space-y-5">
      {messages.map((m) => m.role === "user"
        ? <div key={m.id} className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap rounded-2xl border border-line-2 bg-panel-2/80 px-4 py-2.5 text-[14.5px]">{m.content}</div></div>
        : m.narration
          ? <Announcement key={m.id} m={m} />
          : <MerodMessage key={m.id} m={m} onSend={onSend} onDone={onDone} allowed={allowed} />)}
    </div>
  );
}

function MerodMessage({ m, onSend, onDone, allowed }: { m: any; onSend: (t: string) => void; onDone: () => void; allowed?: string[] }) {
  const widgets = knownWidgets(m.plan?.widgets);
  const t = m.plan?.type;
  const showPlan = t && PLAN_TYPES.has(t);
  const side = widgets.filter((w) => w.kind === "chart" || w.kind === "clarify" || w.kind === "alert");
  const below = widgets.filter((w) => w.kind === "portfolio" || w.kind === "agents");
  return (
    <div className="flex items-start gap-3">
      <MerodAvatar />
      <div className="min-w-0 flex-1 space-y-3">
        {/* Plain text only: model and market text is never rendered as HTML. */}
        <div className={cx("whitespace-pre-wrap text-[14.5px] leading-relaxed", m.status === "error" && "text-down")}>{m.content}</div>
        {(showPlan || side.length > 0) && (
          <div className={cx("grid gap-3", showPlan && side.length > 0 && t !== "clarify" && "lg:grid-cols-2")}>
            {side.map((w, i) => <Widget key={`s${i}`} w={w} onSend={onSend} allowed={allowed} />)}
            {showPlan && (t === "clarify"
              ? <PlanCard message={m} onChip={onSend} onDone={onDone} />
              : <PlanBox m={m} onSend={onSend} onDone={onDone} />)}
          </div>
        )}
        {below.map((w, i) => <Widget key={`b${i}`} w={w} onSend={onSend} allowed={allowed} />)}
        {m.status !== "error" && <AutoModesBar compact />}
      </div>
    </div>
  );
}

/** The plan widget: the existing PlanCard (all approve/dismiss logic unchanged) inside the Talk look, with the engine pipeline. */
function PlanBox({ m, onSend, onDone }: { m: any; onSend: (t: string) => void; onDone: () => void }) {
  const t = m.plan?.type;
  const done = ["executed", "approved"].includes(m.status) || !!m.plan?.result || t === "executed";
  const blocked = m.status === "rejected";
  const label = done ? "Executed" : blocked ? "Blocked" : m.status === "needs_approval" ? "Checked" : "Plan";
  return (
    <div className={cx("rounded-2xl border p-4", done ? "border-up/40 bg-up-soft/10" : blocked ? "border-down/40" : "border-accent/50 bg-panel/70")}>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-accent-2"><Sparkles className="size-3.5" /> Plan · {label}</div>
      {t === "order" && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
          {STEPS.map((s, i) => {
            const ok = done || (i === 0) || (i === 1 && !blocked);
            return (
              <span key={s} className="flex items-center gap-1.5">
                {i > 0 && <span className="h-px w-4 bg-line-2" />}
                <CheckCircle2 className={cx("size-3.5", ok ? "text-up" : blocked && i === 1 ? "text-down" : "text-faint")} />
                <span className={ok ? "text-text" : "text-muted"}>{s}</span>
              </span>
            );
          })}
        </div>
      )}
      <PlanCard message={m} onChip={onSend} onDone={onDone} />
    </div>
  );
}

/** One announcement line, with an Explain button that says in plain words what happened, why, and what to do. */
function Announcement({ m }: { m: any }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ex, setEx] = useState<{ headline: string; lines: string[] } | null>(null);
  async function toggle() {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (ex) return;
    setBusy(true);
    try { setEx(await api("/api/talk/explain", { method: "POST", json: { text: String(m.content ?? "") } })); }
    catch (e: any) { setEx({ headline: "Couldn't explain this one.", lines: [e.message] }); }
    finally { setBusy(false); }
  }
  return (
    <div className="pl-11 text-[12.5px] text-muted">
      <div className="group flex items-start gap-2">
        <Megaphone className="mt-0.5 size-3.5 shrink-0 text-accent-2" />
        <span className="whitespace-pre-wrap">{m.content}</span>
        {typeof m.pnl === "number" && m.pnl !== 0 && (
          <span title={m.pnl > 0 ? "Profit on this sale (after fees)" : "Loss on this sale (after fees)"}
            className={cx("inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold", m.pnl > 0 ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
            {m.pnl > 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
            {m.pnl > 0 ? "Profit" : "Loss"} {m.pnl > 0 ? "+" : "−"}${Math.abs(m.pnl).toFixed(2)}{typeof m.pnlPct === "number" ? ` · ${m.pnlPct >= 0 ? "+" : ""}${m.pnlPct.toFixed(2)}%` : ""}
          </span>
        )}
        <button onClick={toggle} title="Explain this: what happened, why, and what to do"
          className={cx("ml-1 inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px]", open ? "border-accent/50 text-accent-2" : "border-line text-faint hover:border-accent/40 hover:text-text")}>
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Info className="size-3" />}Explain
        </button>
        {m.created_at && <span className="ml-auto shrink-0 text-[10.5px] text-faint">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      {open && ex && (
        <div className="ml-5 mt-1 rounded-lg border border-accent/25 bg-accent-soft/20 p-2 text-[12px] leading-snug text-text">
          <div className="font-semibold">{ex.headline}</div>
          {ex.lines.map((l, i) => <p key={i} className="mt-1 text-muted">{l}</p>)}
        </div>
      )}
    </div>
  );
}
