"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useThrottled } from "@/lib/throttle";
import { ChevronDown, Wallet } from "lucide-react";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";
import { TimeDial } from "@/components/TimeDial";
import { secLabel } from "@/lib/timeDial";

const usd = (n: number) => `$${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Live funds button: folds open to show real-time money, split so they can't be mixed up —
 * 🇺🇸 US dollars (stock brokers: cash + stocks) in green, 🪙 crypto (exchanges & wallets: coins + cash) in purple,
 * and 🧪 paper separately. Refreshes every 10 s and on every fill.
 */
export function LiveFunds({ defaultOpen = false, className, floating = false }: { defaultOpen?: boolean; className?: string; /** pinned to the top-right corner of the screen */ floating?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  // Profit-made window: preset buttons or the custom dial (seconds).
  const [win, setWin] = useState<string>("today");
  const [dialSec, setDialSec] = useState(2 * 3600);
  const { data, refresh } = useApi<any>(open ? `/api/real-money/funds${win === "custom" ? `?seconds=${dialSec}` : ""}` : null, { refreshMs: 10_000 });
  const kick = useThrottled(() => refresh(), 3000);
  useRealtime((e) => { if (open && (e.type === "fill" || e.type === "order")) kick(); });
  const panel = (
    <div className={cx("rounded-xl border border-line bg-bg-2", floating && "max-h-[calc(100dvh-2rem)] overflow-y-auto border-accent/40 shadow-[0_20px_60px_rgba(0,0,0,.7)]", className)}>
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-semibold">
        <span className="size-1.5 rounded-full bg-up pulse-dot" /><Wallet className="size-4 text-accent-2" /> Live funds
        <span className="ml-1 text-[11px] font-normal text-muted">{data ? `🇺🇸 ${usd(data.real.usd.total)} · 🪙 ${usd(data.real.crypto.total)} real · 🧪 ${usd(data.paper.total)} paper · profit made today ${(data.profit?.usd?.today?.pnl ?? 0) + (data.profit?.crypto?.today?.pnl ?? 0) >= 0 ? "+" : "−"}${usd(Math.abs((data.profit?.usd?.today?.pnl ?? 0) + (data.profit?.crypto?.today?.pnl ?? 0)))} real` : "crypto and US dollars, live"}</span>
        <ChevronDown className={cx("ml-auto size-4 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="border-t border-line px-3 pb-3 pt-2">
          {!data ? <div className="h-20 animate-pulse rounded-lg bg-panel-2" /> : (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                <Box tone="usd" title="🇺🇸 US dollars · real" total={data.real.usd.total} lines={[["Cash", data.real.usd.cash], ["Stocks held", data.real.usd.held]]} />
                <Box tone="crypto" title="🪙 Crypto · real" total={data.real.crypto.total} lines={[["Coins held (live prices)", data.real.crypto.held], ["Cash / stablecoins", data.real.crypto.cash]]} />
                <Box tone="paper" title="🧪 Paper (practice)" total={data.paper.total} lines={[["Cash", data.paper.cash], ["Held", data.paper.held]]} />
              </div>
              {/* Profit only: what selling locked in — never the value of what's still held. */}
              <div className="mt-2 rounded-lg border border-[#39ff14]/30 bg-[#39ff14]/5 p-2.5">
                <div className="mb-1 text-[11.5px] font-semibold text-[#39ff14]">Profit made · sold trades only (not holding value)</div>
                <div className="mb-2 flex flex-wrap items-center gap-1">
                  {([["1m", "1m"], ["15m", "15m"], ["30m", "30m"], ["1h", "1h"], ["6h", "6h"], ["today", "Today"], ["7d", "7 days"], ["all", "All time"], ["custom", "Custom"]] as const).map(([k, l]) => (
                    <button key={k} onClick={() => setWin(k)} className={cx("rounded-md border px-2 py-0.5 text-[11px]", win === k ? "border-[#39ff14]/60 bg-[#39ff14]/10 text-[#39ff14]" : "border-line text-muted hover:text-text")}>{l}</button>
                  ))}
                </div>
                {win === "custom" && <TimeDial value={dialSec} onChange={setDialSec} className="mb-2" />}
                <div className="grid gap-2 sm:grid-cols-3">
                  {([["usd", "🇺🇸 US dollars · real"], ["crypto", "🪙 Crypto · real"], ["paper", "🧪 Paper"]] as const).map(([k, l]) => {
                    const p = data.profit?.[k]?.[win] ?? { pnl: 0, sells: 0 };
                    return (
                      <div key={k} className="rounded-lg border border-line/60 bg-bg/40 px-2.5 py-2 text-[11.5px]">
                        <div className="text-muted">{l}</div>
                        <div className={cx("num text-[17px] font-semibold", p.pnl > 0 ? "text-up" : p.pnl < 0 ? "text-down" : "text-muted")}>{p.pnl >= 0 ? "+" : "−"}{usd(Math.abs(p.pnl))}</div>
                        <div className="text-[10.5px] text-faint">{p.sells} sold trade{p.sells === 1 ? "" : "s"} · {win === "custom" ? `last ${secLabel(dialSec)}` : win === "all" ? "all time" : win === "today" ? "since midnight" : `last ${win}`}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
              <ul className="mt-2 space-y-1 text-[12px]">
                {data.accounts.map((a: any) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/60 px-2 py-1">
                    <span className="flex items-center gap-1.5">
                      <span className={cx("rounded px-1.5 py-0.5 text-[10px] font-bold", a.paper ? "bg-[rgba(106,168,255,.14)] text-[#8fbcff]" : a.market === "usd" ? "bg-up/15 text-up" : "bg-[rgba(167,139,250,.15)] text-[#c4b5fd]")}>{a.paper ? "🧪 PAPER" : a.market === "usd" ? "🇺🇸 USD" : "🪙 CRYPTO"}</span>
                      {a.label}{a.liveFromBroker && <span className="text-[10.5px] text-up">· live from broker</span>}
                    </span>
                    <span className="num text-muted">cash {usd(a.cash)} · held {usd(a.held)} ({a.positions}) · <b className="text-text">{usd(a.total)}</b> · profit made <b className={(a.profit?.[win]?.pnl ?? 0) >= 0 ? "text-up" : "text-down"}>{(a.profit?.[win]?.pnl ?? 0) >= 0 ? "+" : "−"}{usd(Math.abs(a.profit?.[win]?.pnl ?? 0))}</b></span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[10.5px] text-faint">Updated {new Date(data.at).toLocaleTimeString()} · refreshes every 10 s and after every trade. Coin values use live market prices; small coins can be hard to sell at that price.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
  if (!floating) return panel;
  if (typeof document === "undefined") return null;
  // Floats over the top-right of the screen, outside the Jump in window; clicks don't close the window behind it.
  return createPortal(<div onClick={(e) => e.stopPropagation()} className={cx("fixed right-3 top-3 z-[85]", open ? "w-[min(620px,calc(100vw-1.5rem))]" : "w-[min(460px,calc(100vw-1.5rem))]")}>{panel}</div>, document.body);
}

function Box({ tone, title, total, lines }: { tone: "usd" | "crypto" | "paper"; title: string; total: number; lines: [string, number][] }) {
  return (
    <div className={cx("rounded-lg border p-2.5", tone === "usd" ? "border-up/40 bg-up/5" : tone === "crypto" ? "border-[#a78bfa]/40 bg-[rgba(167,139,250,.06)]" : "border-[#6aa8ff]/40 bg-[rgba(106,168,255,.06)]")}>
      <div className="text-[11px] font-semibold text-muted">{title}</div>
      <div className={cx("num text-[18px] font-semibold", tone === "usd" ? "text-up" : tone === "crypto" ? "text-[#c4b5fd]" : "text-[#8fbcff]")}>{usd(total)}</div>
      {lines.map(([l, v]) => <div key={l} className="flex justify-between text-[11px] text-muted"><span>{l}</span><span className="num">{usd(v)}</span></div>)}
    </div>
  );
}
