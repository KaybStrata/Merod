"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type Repeat = "once" | "daily" | "weekdays" | "weekly" | "interval";
const inp = "rounded-md border border-line bg-bg px-2 py-1 text-[12px] outline-none focus:border-accent/60";

/** Build the schedule from the form's fields (in the browser's time zone). */
function specOf(f: { repeat: Repeat; time: string; date: string; days: number[]; every: string; unit: "min" | "hour" }) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [h, m] = (f.time || "09:00").split(":").map(Number);
  if (f.repeat === "once") return { kind: "once", at: new Date(`${f.date}T${f.time || "09:00"}`).toISOString(), tz };
  if (f.repeat === "interval") return { kind: "interval", everyMin: Number(f.every || 1) * (f.unit === "hour" ? 60 : 1), tz };
  if (f.repeat === "weekdays") return { kind: "weekly", hour: h, minute: m, weekdays: [1, 2, 3, 4, 5], tz };
  if (f.repeat === "weekly") return { kind: "weekly", hour: h, minute: m, weekdays: f.days, tz };
  return { kind: "daily", hour: h, minute: m, tz };
}
/** Turn a saved schedule back into form fields (for editing). */
function fieldsOf(spec: any) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const today = new Date(); const d = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  if (!spec) return { repeat: "daily" as Repeat, time: "09:00", date: d, days: [1], every: "15", unit: "min" as const };
  if (spec.kind === "once") { const a = new Date(spec.at); return { repeat: "once" as Repeat, time: `${pad(a.getHours())}:${pad(a.getMinutes())}`, date: `${a.getFullYear()}-${pad(a.getMonth() + 1)}-${pad(a.getDate())}`, days: [1], every: "15", unit: "min" as const }; }
  if (spec.kind === "interval") return { repeat: "interval" as Repeat, time: "09:00", date: d, days: [1], every: String(spec.everyMin % 60 === 0 ? spec.everyMin / 60 : spec.everyMin), unit: (spec.everyMin % 60 === 0 ? "hour" : "min") as "min" | "hour" };
  const time = `${pad(spec.hour ?? 9)}:${pad(spec.minute ?? 0)}`;
  if (spec.kind === "weekly") return { repeat: (spec.weekdays?.join() === "1,2,3,4,5" ? "weekdays" : "weekly") as Repeat, time, date: d, days: spec.weekdays ?? [1], every: "15", unit: "min" as const };
  return { repeat: "daily" as Repeat, time, date: d, days: [1], every: "15", unit: "min" as const };
}

/**
 * Schedules tab: schedule a trade (buy / sell, coin or stock, amount, when, how often) or edit any schedule's
 * instruction and timing. `edit` = an existing schedule to change; otherwise a new one is made.
 */
export function ScheduleTradeForm({ edit, onDone }: { edit?: any; onDone: () => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<"trade" | "prompt">(edit ? "prompt" : "trade");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [sym, setSym] = useState("");
  const [amt, setAmt] = useState("50");
  const [unit$, setUnit$] = useState<"usd" | "pct">("usd");
  const [extra, setExtra] = useState("");
  const [prompt, setPrompt] = useState(edit?.prompt ?? "");
  const [f, setF] = useState<{ repeat: Repeat; time: string; date: string; days: number[]; every: string; unit: "min" | "hour" }>(fieldsOf(edit?.spec));
  const [busy, setBusy] = useState(false);
  const tradeText = () => {
    const s = sym.trim().toUpperCase().replace(/^\$/, "");
    if (!s) return "";
    const what = side === "buy" ? (unit$ === "usd" ? `buy $${amt || 0} of ${s}` : `buy ${s} with ${amt || 0}% of my cash`) : (unit$ === "usd" ? `sell $${amt || 0} of ${s}` : `sell ${amt || 0}% of my ${s}`);
    return `${what}${extra.trim() ? `, ${extra.trim()}` : ""}`;
  };
  async function save() {
    const text = mode === "trade" ? tradeText() : prompt.trim();
    if (!text) return toast(mode === "trade" ? "Type the coin or stock (e.g. SOL, NVDA)" : "Write what it should do", "down");
    if (f.repeat === "weekly" && !f.days.length) return toast("Pick at least one day", "down");
    setBusy(true);
    try {
      const spec = specOf(f);
      if (edit) await api("/api/schedules", { method: "PATCH", json: { id: edit.id, prompt: text, spec } });
      else await api("/api/schedules", { method: "POST", json: { prompt: text, spec } });
      toast(edit ? "Schedule updated" : "Scheduled", "up"); onDone();
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  const btn = (on: boolean) => cx("rounded-md border px-2 py-0.5 text-[11.5px]", on ? "border-accent/60 bg-accent-soft text-accent-2" : "border-line text-muted hover:text-text");
  return (
    <div className="space-y-2 rounded-lg border border-accent/30 bg-bg-2/60 p-2 text-[12px]">
      <div className="flex gap-1">
        <button onClick={() => setMode("trade")} className={btn(mode === "trade")}>Trade</button>
        <button onClick={() => setMode("prompt")} className={btn(mode === "prompt")}>Any instruction</button>
      </div>
      {mode === "trade" ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <button onClick={() => setSide("buy")} className={btn(side === "buy")}>Buy</button>
            <button onClick={() => setSide("sell")} className={btn(side === "sell")}>Sell</button>
            <input value={sym} onChange={(e) => setSym(e.target.value)} placeholder="SOL, NVDA, BONK…" className={cx(inp, "w-28 uppercase")} />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <input value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className={cx(inp, "w-20 text-right")} />
            <button onClick={() => setUnit$("usd")} className={btn(unit$ === "usd")}>$</button>
            <button onClick={() => setUnit$("pct")} className={btn(unit$ === "pct")}>{side === "sell" ? "% of holding" : "% of cash"}</button>
          </div>
          <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Optional: “then sell at +3%”, “stop loss 5%”, “only if it's down 2% today”" className={cx(inp, "w-full")} />
          {tradeText() && <div className="text-[11px] text-faint">Will run: “{tradeText()}”</div>}
        </div>
      ) : (
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} placeholder="Anything you'd type in the prompt box, e.g. “buy the top 10 Solana meme coins and sell on a 1% loop”" className={cx(inp, "w-full resize-y")} />
      )}
      <div className="flex flex-wrap items-center gap-1">
        {(["once", "daily", "weekdays", "weekly", "interval"] as const).map((r) => (
          <button key={r} onClick={() => setF({ ...f, repeat: r })} className={btn(f.repeat === r)}>{r === "once" ? "Once" : r === "daily" ? "Every day" : r === "weekdays" ? "Weekdays" : r === "weekly" ? "Pick days" : "Every …"}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {f.repeat === "once" && <input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} className={inp} />}
        {f.repeat !== "interval" && <input type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} className={inp} />}
        {f.repeat === "weekly" && DAY.map((d, i) => (
          <button key={d} onClick={() => setF({ ...f, days: f.days.includes(i) ? f.days.filter((x: number) => x !== i) : [...f.days, i] })} className={btn(f.days.includes(i))}>{d}</button>
        ))}
        {f.repeat === "interval" && <>
          <span className="text-muted">every</span>
          <input value={f.every} onChange={(e) => setF({ ...f, every: e.target.value.replace(/\D/g, "") })} inputMode="numeric" className={cx(inp, "w-14 text-right")} />
          <button onClick={() => setF({ ...f, unit: "min" })} className={btn(f.unit === "min")}>minutes</button>
          <button onClick={() => setF({ ...f, unit: "hour" })} className={btn(f.unit === "hour")}>hours</button>
        </>}
        <span className="text-[10.5px] text-faint">{Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop()?.replace(/_/g, " ")} time</span>
      </div>
      <div className="flex justify-end gap-1.5">
        <button onClick={onDone} className="rounded-md px-2 py-1 text-[12px] text-muted hover:text-text">Cancel</button>
        <button onClick={save} disabled={busy} className="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-bg disabled:opacity-60">{busy ? "Saving…" : edit ? "Save changes" : "Schedule it"}</button>
      </div>
      <p className="text-[10.5px] text-faint">Scheduled trades follow your normal limits, skills and approvals, and use the money mode you're in (paper or real).</p>
    </div>
  );
}
