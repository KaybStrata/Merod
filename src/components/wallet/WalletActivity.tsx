"use client";
import { useState } from "react";
import { useThrottled } from "@/lib/throttle";
import { createPortal } from "react-dom";
import { Activity, X, ArrowDownLeft, ArrowUpRight, Repeat, Link2 } from "lucide-react";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";
import { MoneyBadge } from "@/components/MoneyBadge";

const FILTERS: [string, string][] = [["all", "All"], ["money", "Money in/out"], ["deposits", "Deposits"], ["withdrawals", "Withdrawals"], ["trades", "Trades"], ["accounts", "Accounts"], ["real", "💵 Real only"], ["paper", "🧪 Paper only"]];
const WINDOWS: [string, number][] = [["1h", 3600], ["24h", 86_400], ["7d", 604_800], ["30d", 2_592_000], ["All", 315_360_000]];
const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ICON: Record<string, any> = { deposit: ArrowDownLeft, withdrawal: ArrowUpRight, trade: Repeat, account: Link2 };

/** Wallet & Funding "Activity" button: a live side panel of money in/out, trades per account and accounts connected. */
export function WalletActivity() {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("all");
  const [win, setWin] = useState(604_800);
  const { data, refresh } = useApi<any>(open ? `/api/wallet/activity?filter=${filter}&seconds=${win}` : null, { refreshMs: 5000 });
  const kick = useThrottled(() => refresh(), 2500);
  useRealtime((e) => { if (open && ["fill", "order", "funding", "trade"].includes(e.type)) kick(); });
  const s = data?.summary;
  return (
    <>
      <button onClick={() => setOpen(true)} title="Live activity for your money: deposits, withdrawals, paper money, trades per account and accounts connected"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12.5px] text-muted hover:border-accent/50 hover:text-text">
        <span className="size-1.5 rounded-full bg-up pulse-dot" /><Activity className="size-3.5" />Activity
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[70] flex justify-end bg-black/50" onClick={() => setOpen(false)}>
          <aside className="flex h-full w-full max-w-[460px] flex-col border-l border-line bg-bg-2 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-accent-2" /> Wallet activity <span className="flex items-center gap-1 rounded-full border border-up/40 px-2 py-0.5 text-[10px] font-semibold text-up"><span className="size-1.5 rounded-full bg-up pulse-dot" />LIVE</span></span>
              <button onClick={() => setOpen(false)} className="rounded-md p-1 text-muted hover:text-text" aria-label="Close"><X className="size-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
                {WINDOWS.map(([l, v]) => <button key={l} onClick={() => setWin(v)} className={cx("rounded-md px-2 py-0.5 text-[11.5px]", win === v ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>{l}</button>)}
              </div>
              {s && (
                <div className="grid grid-cols-2 gap-2 border-b border-line px-4 py-3 text-[11.5px]">
                  <div className="rounded-lg border border-warn/40 bg-warn-soft/20 p-2">
                    <MoneyBadge kind="real" />
                    <div className="mt-1 text-muted">In {usd(s.realIn)} · Out {usd(s.realOut)}</div>
                    <div>Profit made (sold): <b className={s.realProfit >= 0 ? "text-up" : "text-down"}>{usd(s.realProfit)}</b></div>
                  </div>
                  <div className="rounded-lg border border-[#6aa8ff]/40 bg-[rgba(106,168,255,.06)] p-2">
                    <MoneyBadge kind="paper" />
                    <div className="mt-1 text-muted">Added {usd(s.paperIn)} · Taken out {usd(s.paperOut)}</div>
                    <div>Profit made (sold): <b className={s.paperProfit >= 0 ? "text-up" : "text-down"}>{usd(s.paperProfit)}</b></div>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
                {FILTERS.map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={cx("rounded-md px-2 py-0.5 text-[11.5px]", filter === k ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>{l}</button>)}
              </div>
              <ol>
                {!data && <li className="p-8 text-center text-[12px] text-faint">Loading…</li>}
                {data && !data.items.length && <li className="p-8 text-center text-[12px] text-faint">Nothing here in this window. Deposits, withdrawals, paper money, trades and new accounts show up the moment they happen.</li>}
                {data?.items.map((i: any) => {
                  const I = ICON[i.kind] ?? Activity;
                  return (
                    <li key={i.id} className="flex gap-2.5 border-b border-line/50 px-4 py-2.5">
                      <I className={cx("mt-0.5 size-4 shrink-0", i.kind === "deposit" ? "text-up" : i.kind === "withdrawal" ? "text-down" : "text-accent-2")} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex items-center gap-1.5"><MoneyBadge kind={i.paper ? "paper" : "real"} />{i.status && i.status !== "completed" && i.status !== "filled" && i.status !== "active" && <span className="text-warn">{String(i.status).replace(/_/g, " ")}</span>}</span>
                          <span className="num shrink-0 text-faint">{new Date(i.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                        </div>
                        <div className="text-[12.5px] leading-snug">{i.title}
                          {i.amount != null && i.kind === "trade" && <span className={cx("num ml-1.5 rounded px-1 text-[10.5px] font-semibold", i.amount >= 0 ? "bg-up/15 text-up" : "bg-down/15 text-down")}>{i.amount >= 0 ? "+" : ""}{usd(i.amount)}</span>}
                        </div>
                        {i.body && <div className="text-[11px] text-muted">{i.body}</div>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </aside>
        </div>, document.body)}
    </>
  );
}
