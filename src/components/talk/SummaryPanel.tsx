"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, ClipboardList, Maximize2, X, RefreshCw } from "lucide-react";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";

const WINDOWS: [string, number][] = [["1h", 60], ["6h", 360], ["24h", 1440], ["7d", 10_080], ["30d", 43_200]];

/** One summary line: section headings bold, bullets indented. */
function Lines({ text, compact }: { text: string; compact?: boolean }) {
  return (
    <div className={cx("space-y-0.5 whitespace-pre-wrap leading-snug", compact ? "text-[11px]" : "text-[12.5px]")}>
      {text.split("\n").filter((l) => l.trim()).map((l, i) =>
        /^[•\s]/.test(l) ? <div key={i} className="pl-2 text-muted">{l.trim()}</div>
          : <div key={i} className={cx("font-semibold text-text", i > 0 && "pt-1")}>{l.trim()}</div>)}
    </div>
  );
}

/**
 * Talk sidebar: a live summary of everything in Merod (money, switches, trades, bots, AI bots, Auton, auto switches,
 * Mimic, skills/rules, schedules, e-wallets, alerts, Momo, learning, Map, funding, needs attention). Pick a window;
 * it refreshes every minute and on new trades. Expand for the full view.
 */
export function SummaryPanel({ className }: { className?: string }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem("merod-summary-open") === "1"; } catch { return false; } });
  const [win, setWin] = useState(() => { try { return Number(localStorage.getItem("merod-summary-win")) || 1440; } catch { return 1440; } });
  const [pop, setPop] = useState(false);
  const { data, refresh, loading } = useApi<any>(open || pop ? `/api/summary?minutes=${win}` : null, { refreshMs: 60_000 }) as any;
  const kick = useRef(0);
  useRealtime((e) => { if ((e.type === "fill" || e.type === "order") && Date.now() - kick.current > 15_000) { kick.current = Date.now(); refresh?.(); } });
  useEffect(() => { if (!pop) return; const k = (e: KeyboardEvent) => e.key === "Escape" && setPop(false); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [pop]);
  const toggle = () => setOpen((o) => { try { localStorage.setItem("merod-summary-open", o ? "0" : "1"); } catch { /* ignore */ } return !o; });
  const pickWin = (m: number) => { setWin(m); try { localStorage.setItem("merod-summary-win", String(m)); } catch { /* ignore */ } };
  const text: string = data?.text ?? "";
  // Compact view: the money line, switches and needs-attention first.
  const short = text.split("\n").filter((l) => /^(💰|🎛️|🔁|🤖|⚠️)|^• (Cash|Real profit|Bot trading|.*filled|\d+ running|.*waiting|Your emergency)/.test(l.trim())).slice(0, 9).join("\n");
  const Windows = ({ big }: { big?: boolean }) => (
    <div className="flex gap-0.5">
      {WINDOWS.map(([l, m]) => <button key={l} onClick={() => pickWin(m)} className={cx("rounded px-1.5 py-0.5", big ? "text-[11.5px]" : "text-[10px]", win === m ? "bg-panel-2 text-text" : "text-faint hover:text-text")}>{l}</button>)}
    </div>
  );
  return (
    <div className={cx("rounded-xl border border-line bg-panel/60 p-2", className)}>
      <div className="flex items-center gap-1.5">
        <button onClick={toggle} className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] font-semibold" aria-expanded={open}>
          {open ? <ChevronDown className="size-3 text-faint" /> : <ChevronRight className="size-3 text-faint" />}
          <ClipboardList className="size-3.5 text-accent-2" />Summary
        </button>
        <button onClick={() => refresh?.()} title="Refresh now" className="rounded-md p-1 text-faint hover:bg-panel-2 hover:text-text"><RefreshCw className={cx("size-3", loading && "animate-spin")} /></button>
        <button onClick={() => setPop((v) => !v)} title="Open the full summary of everything in Merod" className={cx("rounded-md p-1 hover:bg-panel-2", pop ? "text-accent-2" : "text-faint hover:text-text")}><Maximize2 className="size-3.5" /></button>
      </div>
      {open && (
        <div className="mt-1.5 space-y-1">
          <Windows />
          {!data ? <div className="text-[11px] text-faint">Loading…</div> : <Lines text={short || text} compact />}
          <button onClick={() => setPop(true)} className="block pt-0.5 text-[11px] text-accent-2 hover:underline">Everything (all parts of Merod) →</button>
        </div>
      )}
      {pop && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[70]" onClick={() => setPop(false)}>
          <div className="absolute bottom-4 left-[290px] flex max-h-[min(86dvh,900px)] w-[min(560px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-line-2 bg-bg-2 shadow-[0_20px_70px_rgba(0,0,0,.6)] max-lg:left-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 border-b border-line px-4 py-3">
              <ClipboardList className="size-4 text-accent-2" />
              <div className="min-w-0 flex-1 text-[14px] font-semibold">Summary of everything</div>
              <Windows big />
              <button onClick={() => setPop(false)} className="rounded-md p-1 text-faint hover:text-text" aria-label="Close"><X className="size-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">{!data ? <div className="text-[12px] text-faint">Loading…</div> : <Lines text={text} />}</div>
            <div className="border-t border-line px-4 py-2 text-[10.5px] text-faint">Refreshes every minute. Ask in any chat box: “summarize everything”, “status of Auton”, “recap the last hour”.</div>
          </div>
        </div>, document.body)}
    </div>
  );
}
