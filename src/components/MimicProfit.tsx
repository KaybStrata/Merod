"use client";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { cx } from "@/components/ui";
import { ScopePnlCard } from "@/components/ScopePnl";

const W = [["1h", "1 hour"], ["24h", "24 hours"], ["7d", "7 days"], ["all", "All time"]] as const;
const money = (n: number) => `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: Math.abs(n) < 1000 ? 2 : 0 })}`;
const tone = (n: number) => (n > 0 ? "text-up" : n < 0 ? "text-down" : "text-muted");

/** Mimic profit from SOLD trades only (what each copied wallet / trader actually made you; coins still held don't count). */
export function MimicProfit() {
  const { data } = useApi<any>("/api/copy/profit", { refreshMs: 30_000 });
  const [w, setW] = useState<(typeof W)[number][0]>("24h");
  const items: any[] = (data?.items ?? []).slice().sort((a: any, b: any) => b.windows[w].profit - a.windows[w].profit);
  return (
    <div className="space-y-3">
      <ScopePnlCard scope="copy" title="Mimic · profit (sold only)" className="surface rounded-2xl p-3" />
      <section className="surface rounded-2xl p-3 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="text-[13px] font-semibold">Profit (sold) by copied wallet / trader</div>
          <span className="text-[11px] text-faint">coins still held don&apos;t count</span>
          <div className="ml-auto flex gap-0.5 text-[11px]">
            {W.map(([k, label]) => <button key={k} onClick={() => setW(k)} className={cx("rounded px-1.5 py-0.5", w === k ? "bg-accent-soft text-accent-2" : "text-faint hover:text-text")}>{label}</button>)}
          </div>
        </div>
        {data && (
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {W.map(([k, label]) => (
              <div key={k} className={cx("rounded-lg border px-2.5 py-1.5", k === w ? "border-accent/50 bg-accent-soft/20" : "border-line")}>
                <div className="text-[10.5px] text-faint">{label}</div>
                <div className={cx("num text-[14px] font-semibold", tone(data.total[k].profit))}>{money(data.total[k].profit)}</div>
                <div className="text-[10.5px] text-muted">{data.total[k].wins}/{data.total[k].sales} sales won</div>
              </div>
            ))}
          </div>
        )}
        <div className="mt-2 max-h-[420px] space-y-1 overflow-y-auto">
          {!data && <div className="text-faint">Loading…</div>}
          {data && !items.length && <div className="text-faint">No Mimic sales yet.</div>}
          {items.map((x) => (
            <div key={x.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-line/60 px-2.5 py-1.5">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{x.label}</div>
                <div className="text-[10.5px] text-faint">{x.status ?? "removed"} · {x.paper ? "paper" : "real"} · {x.windows[w].wins}/{x.windows[w].sales} sales won</div>
              </div>
              <div className={cx("num shrink-0 text-right font-semibold", tone(x.windows[w].profit))}>{money(x.windows[w].profit)}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
