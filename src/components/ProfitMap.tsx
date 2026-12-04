"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Grid3x3, X } from "lucide-react";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";

const fmt = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2, minimumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 })}`;

const money = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2, minimumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 })}`;

/**
 * The grid: the whole truth for each source × time frame. Big number = net of sold trades; under it, what the winners
 * made and what the losers lost, so a small net never hides a big loss. Open positions (not sold) are shown below.
 */
export function ProfitMapGrid() {
  const { data, refresh } = useApi<any>("/api/pnl/map", { refreshMs: 15_000 });
  const kick = useRef(0);
  useRealtime((e) => { if (e.type === "fill" && Date.now() - kick.current > 5000) { kick.current = Date.now(); refresh(); } });
  if (!data) return <div className="p-4 text-[12px] text-faint">Loading…</div>;
  const frames: string[] = data.frames;
  const allRow = data.rows.find((r: any) => r.key === "all");
  const life = allRow?.cells[allRow.cells.length - 1];
  const h = data.held;
  return (
    <div className="overflow-x-auto">
      {life && life.sold > 0 && (
        <div className="mb-2 rounded-lg border border-line bg-panel/50 px-3 py-2 text-[12px] leading-relaxed text-muted">
          <b className="text-text">All time, sold trades:</b> winners made <b className="text-up">+{money(life.gains)}</b> on {life.wins} sell{life.wins === 1 ? "" : "s"}, losers lost <b className="text-down">−{money(life.losses)}</b> on {life.losers} sell{life.losers === 1 ? "" : "s"}
          {life.fees > 0 && <>, fees <b className="text-down">−{money(life.fees)}</b> (already taken out)</>} → net <b className={life.profit >= 0 ? "text-up" : "text-down"}>{fmt(life.profit)}</b>.
        </div>
      )}
      <table className="w-full min-w-[720px] border-separate border-spacing-1 text-[11.5px]">
        <thead><tr><th className="text-left text-[10.5px] font-medium text-faint">Source</th>{frames.map((f) => <th key={f} className="text-[10.5px] font-medium text-faint">{f}</th>)}</tr></thead>
        <tbody>
          {data.rows.map((r: any) => (
            <tr key={r.key}>
              <td className={cx("whitespace-nowrap pr-2 font-medium", r.key === "all" ? "text-[#39ff14]" : "text-text")}>{r.label}</td>
              {r.cells.map((c: any, i: number) => (
                <td key={i} title={c.sold === 0 ? `${r.label}, ${frames[i]}: nothing sold in this window, so no profit or loss yet` :
                    `${r.label}, ${frames[i]}: ${c.sold} sold trade${c.sold === 1 ? "" : "s"}\n• ${c.wins} winner${c.wins === 1 ? "" : "s"} made +${money(c.gains)}\n• ${c.losers} loser${c.losers === 1 ? "" : "s"} lost −${money(c.losses)}${c.fees > 0 ? `\n• fees −${money(c.fees)} (already taken out)` : ""}\n= net ${fmt(c.profit)}`}
                  className={cx("num rounded px-1.5 py-1 text-center", c.sold === 0 ? "bg-panel/40 text-faint" : c.profit > 0 ? "bg-up/10" : c.profit < 0 ? "bg-down/10" : "bg-panel/60",
                    r.key === "all" && "ring-1 ring-[#39ff14]/30")}>
                  {c.sold === 0 ? "—" : (
                    <>
                      <div className={cx("font-semibold", c.profit > 0 ? "text-up" : c.profit < 0 ? "text-down" : "text-muted")}>{fmt(c.profit)}</div>
                      {(c.gains !== 0 || c.losses !== 0) && <div className="text-[9.5px] leading-tight"><span className="text-up">+{money(c.gains)}</span> <span className="text-down">−{money(c.losses)}</span></div>}
                    </>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {h && h.positions > 0 && (
        <div className="mt-2 rounded-lg border border-line bg-panel/50 px-3 py-2 text-[12px] leading-relaxed text-muted">
          <b className="text-text">Still held (not sold, so not in the grid above):</b> {h.positions - h.stuck} position{h.positions - h.stuck === 1 ? "" : "s"} cost {money(h.cost)}, worth {money(h.value)} now →{" "}
          <b className={h.unrealized >= 0 ? "text-up" : "text-down"}>{fmt(h.unrealized)}</b> if sold now (<span className="text-up">+{money(h.up)}</span> on the ones up, <span className="text-down">−{money(h.down)}</span> on the ones down).
          {h.stuck > 0 && <> <span className="text-warn">{h.stuck} more ({money(h.stuckCost)} paid) have a price over 6 hours old, so their real value is unknown and could be much lower.</span></>}
        </div>
      )}
      <p className="mt-1 text-[10.5px] text-faint">Big number = net of trades sold in that window. Small numbers = what the winners made (+) and the losers lost (−). Fees are already taken out. Hover any cell for the full breakdown.</p>
    </div>
  );
}

/** Top-bar button: opens the Profit map under it. */
export function ProfitMapButton() {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState({ top: 56, right: 16 });
  useEffect(() => {
    if (!open) return;
    const r = btn.current?.getBoundingClientRect();
    if (r) setPos({ top: Math.round(r.bottom + 8), right: Math.max(8, Math.round(window.innerWidth - r.right)) });
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <>
      <button ref={btn} onClick={() => setOpen((v) => !v)} title="Profit map: real profit (sold trades only) for every source and time frame"
        className={cx("flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium", open ? "border-[#39ff14]/60 text-[#39ff14]" : "border-line text-muted hover:border-line-2 hover:text-text")}>
        <Grid3x3 className="size-3.5" /><span className="hidden 2xl:inline">Profit map</span>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)}>
          <div className="absolute w-[min(760px,calc(100vw-16px))] rounded-2xl border border-line-2 bg-bg-2 p-3 shadow-[0_20px_70px_rgba(0,0,0,.6)]" style={{ top: pos.top, right: pos.right }} onClick={(e) => e.stopPropagation()}>
            <div className="mb-1.5 flex items-center gap-2">
              <Grid3x3 className="size-4 text-[#39ff14]" />
              <div className="flex-1 text-[13.5px] font-semibold">Profit map <span className="font-normal text-muted">· sold trades only, no coin/stock value</span></div>
              <button onClick={() => setOpen(false)} className="rounded-md p-1 text-faint hover:text-text" aria-label="Close"><X className="size-4" /></button>
            </div>
            <ProfitMapGrid />
          </div>
        </div>, document.body)}
    </>
  );
}
