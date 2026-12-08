"use client";
import { useState } from "react";
import { useThrottled } from "@/lib/throttle";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { PnlLine } from "@/components/talk/TabPnl";
import { cx } from "@/components/ui";
import { usd } from "@/lib/format";
import { TimeDial } from "@/components/TimeDial";
import { secLabel } from "@/lib/timeDial";

export type PnlScope = "trades" | "bot" | "auto" | "modo" | "copy" | "auton" | "prompt" | "manual" | "options" | "stocks_crypto" | "switches" | "jumpin" | "allsee";
const RANGES: [string, number | null, string, string][] = [
  ["1m", 60, "previous minute", "last minute"], ["30m", 1800, "previous 30 min", "last 30 min"],
  ["1H", 3600, "previous hour", "this hour"], ["24H", 86_400, "previous 24h", "last 24h"], ["7D", 7 * 86_400, "previous 7 days", "this week"],
  ["30D", 30 * 86_400, "previous 30 days", "this month"], ["All", null, "", "all time"],
];
export const SCOPE_TITLE: Record<PnlScope, string> = { trades: "All trades", allsee: "AllSee", bot: "Bots", auto: "Auto trading", modo: "Tomo", copy: "Mimic", auton: "Auton", prompt: "Prompts", manual: "Your orders", options: "Options", stocks_crypto: "Coins & stocks", switches: "Auto switches", jumpin: "Jump in (real money)" };

/** Shared "Profit line" toggle (remembered): a neon green line on top of the graph with profit from closed trades only. */
export function useProfitOnly(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState(() => { try { return localStorage.getItem("merod-pnl-profit") === "1"; } catch { return false; } });
  return [on, (v: boolean) => { setOn(v); try { localStorage.setItem("merod-pnl-profit", v ? "1" : "0"); } catch { /* ignore */ } }];
}
export function ProfitToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => onChange(!on)} title={on ? "Neon profit line on: profit from closed (sold) trades only. Click to hide it." : "Show a neon green line with profit from closed (sold) trades only"}
      className={cx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] transition", on ? "border-[#39ff14]/70 bg-[#39ff14]/10 text-[#39ff14] shadow-[0_0_10px_#39ff1466]" : "border-line text-muted hover:text-text")}>
      <span className={cx("relative h-2.5 w-4 rounded-full", on ? "bg-[#39ff14]" : "bg-panel-2 ring-1 ring-line")}><span className={cx("absolute top-[1px] size-2 rounded-full bg-white transition-all", on ? "left-[7px]" : "left-[1px]")} /></span>Profit line
    </button>
  );
}

/**
 * One group's own P&L graph (all trades, bots, auto, Tomo, Mimic, Auton…), optionally only what one Talk tab started.
 * Pick a range; it's compared with the period before. "Profit" shows closed-trade profit only.
 */
export function ScopePnlCard({ scope, conv, refId, title, className }: { scope: PnlScope; conv?: string | null; refId?: string; title?: string; className?: string }) {
  // Each graph (tab, filter, bot) remembers its own range; "Custom" uses the time dial (1 minute → 5 years).
  const store = `merod-pnl-range:${scope}:${conv ?? "all"}:${refId ?? ""}`;
  const [ri, setRiState] = useState<number>(() => { try { const v = JSON.parse(localStorage.getItem(store) ?? "null"); return typeof v?.ri === "number" && v.v === 2 ? v.ri : 3; } catch { return 3; } });
  const [dialSec, setDialState] = useState<number>(() => { try { const v = JSON.parse(localStorage.getItem(store) ?? "null"); return typeof v?.dial === "number" ? v.dial : 3 * 3600; } catch { return 3 * 3600; } });
  const remember = (next: { ri?: number; dial?: number }) => { try { localStorage.setItem(store, JSON.stringify({ v: 2, ri: next.ri ?? ri, dial: next.dial ?? dialSec })); } catch { /* ignore */ } };
  const setRi = (i: number) => { setRiState(i); remember({ ri: i }); };
  const setDial = (sec: number) => { setDialState(sec); remember({ dial: sec }); };
  const custom = ri === RANGES.length;
  const [profitOnly, setProfitOnly] = useProfitOnly();
  const [label, range, prevLabel, nowLabel] = custom ? ["Custom", dialSec, `previous ${secLabel(dialSec)}`, `last ${secLabel(dialSec)}`] as const : [RANGES[ri][0], RANGES[ri][1], RANGES[ri][2], RANGES[ri][3]];
  const pnl = useApi<any>(`/api/pnl/scope?scope=${scope}${range ? `&range=${range}` : ""}${conv ? `&conv=${conv}` : ""}${refId ? `&ref=${refId}` : ""}`, { refreshMs: 10_000 });
  const kick = useThrottled(() => pnl.refresh(), 3000);
  useRealtime((e) => { if (e.type === "fill" || e.type === "order") kick(); });
  const d = pnl.data;
  const p = d?.period?.pnl ?? 0, prev = d?.previous?.pnl ?? null, up = p >= 0;
  const color = up ? "var(--color-up, #22c55e)" : "var(--color-down, #f0506e)";
  const delta = prev == null ? null : p - prev;
  const pts = !d ? [] : d.points;
  // Neon profit line: the same trades, closed-trade profit only (no open positions).
  const profitPts = !d || !profitOnly ? undefined : [...d.points.slice(0, -1).map((x: any) => ({ time: x.time, value: x.value })), { time: d.points[d.points.length - 1].time, value: d.period.realized }];
  return (
    <div className={className}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">{title ?? `${SCOPE_TITLE[scope]}${conv ? " · this tab" : ""}`} · P&L</span>
        <div className="flex items-center gap-1">
          <ProfitToggle on={profitOnly} onChange={setProfitOnly} />
          <div className="flex rounded-md border border-line p-0.5">
            {RANGES.map(([l], i) => <button key={l} onClick={() => setRi(i)} className={cx("rounded px-1.5 py-0.5 text-[10.5px]", ri === i ? "bg-panel-2 text-text" : "text-muted hover:text-text")}>{l}</button>)}
            <button onClick={() => setRi(RANGES.length)} title="Pick any time range with the dial" className={cx("rounded px-1.5 py-0.5 text-[10.5px]", custom ? "bg-panel-2 text-text" : "text-muted hover:text-text")}>{custom ? secLabel(dialSec) : "Custom"}</button>
          </div>
        </div>
      </div>
      {custom && <TimeDial value={dialSec} onChange={setDial} className="mt-1.5" />}
      {!d ? <div className="h-[140px] text-[11px] text-faint">Loading…</div> : (
        <>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className={cx("num text-[22px] font-semibold", up ? "text-up" : "text-down")}>{up ? "+" : "−"}{usd(Math.abs(p))}</span>
            <span className="text-[11px] text-muted" title="Total change in this period: profit from sales PLUS how much the coins/stocks you still hold went up or down. Held coins can fall even while sales make profit.">{nowLabel} · incl. holdings</span>
            {profitOnly && <span className="num text-[11.5px] font-semibold text-[#39ff14] [text-shadow:0_0_8px_#39ff14]" title="Profit from closed (sold) trades in this period">profit {d.period.realized >= 0 ? "+" : "−"}{usd(Math.abs(d.period.realized))}</span>}
            {profitOnly && Number(d.period.costSold) > 0 && <span className="num text-[11px] text-muted" title="What the sold coins/stocks cost to buy: the money really put in to make that profit">on {usd(Number(d.period.costSold))} put in</span>}
          </div>
          {prev != null && (
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
              {delta! >= 0 ? <ArrowUpRight className="size-3.5 text-up" /> : <ArrowDownRight className="size-3.5 text-down" />}
              <span className={cx("num", delta! >= 0 ? "text-up" : "text-down")}>{delta! >= 0 ? "+" : "−"}{usd(Math.abs(delta!))}</span>
              <span className="text-muted">vs {prevLabel} ({prev >= 0 ? "+" : "−"}{usd(Math.abs(prev))})</span>
            </div>
          )}
          <PnlLine pts={pts} color={color} height={100} overlay={profitPts} nowLabel={range ? "this period, now (incl. open)" : "now (incl. open)"} />
          {!d.orders && <div className="mt-0.5 text-[10.5px] text-faint">No trades {conv ? "from this tab" : `from ${SCOPE_TITLE[scope].toLowerCase()}`} yet — the line starts at $0 and moves with the first trade.{conv ? " Trades started elsewhere (other tabs, bots page, Auton) show under “Everything”." : ""}</div>}
          <PnlExplain d={d} period={nowLabel} prevLabel={prevLabel} what={title ?? SCOPE_TITLE[scope]} />
          {/* Profit made: only what sold trades made or lost in this window — no coin/stock value, no holdings. */}
          {(() => {
            const pr = Number(d.period.realized ?? 0), g = Number(d.period.gains ?? 0), l = Number(d.period.losses ?? 0);
            return (
              <div className="mt-1 rounded-md border border-[#39ff14]/30 bg-[#39ff14]/5 px-2 py-1.5"
                title="Profit made = what trades SOLD in this window made or lost. Coins and stocks you still hold (and their value) are NOT counted.">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[10.5px] font-semibold text-[#39ff14]">Profit made · sold trades only</span>
                  <span className={cx("num text-[15px] font-semibold", pr > 0 ? "text-up" : pr < 0 ? "text-down" : "text-muted")}>{d.period.closed ? `${pr >= 0 ? "+" : "−"}${usd(Math.abs(pr))}` : "$0.00"}</span>
                </div>
                {d.period.closed > 0 && Number(d.period.costSold) > 0 && (
                  <div className="num mt-0.5 text-[11px] text-muted" title="Money put in = what the coins/stocks that were sold cost to buy (including fees). This is the real investment that made this profit; holdings you still have aren't counted.">
                    on <span className="font-semibold text-text">{usd(Number(d.period.costSold))}</span> put in · return <span className={pr >= 0 ? "text-up" : "text-down"}>{pr >= 0 ? "+" : "−"}{Math.abs((pr / Number(d.period.costSold)) * 100).toFixed(2)}%</span>
                  </div>
                )}
                <div className="num text-[10px] text-faint">{d.period.closed
                  ? <>{d.period.wins} won <span className="text-up">+{usd(g)}</span> · {d.period.closed - d.period.wins} lost <span className="text-down">−{usd(Math.abs(l))}</span>{d.period.fees ? <> · fees −{usd(d.period.fees)} (taken out)</> : null} · {nowLabel}</>
                  : <>Nothing sold ({nowLabel}), so no profit or loss yet. All time: <span className={Number(d.realized) >= 0 ? "text-up" : "text-down"}>{Number(d.realized) >= 0 ? "+" : "−"}{usd(Math.abs(Number(d.realized ?? 0)))}</span></>}</div>
              </div>
            );
          })()}
          <div className="mt-1 grid grid-cols-3 gap-1 text-center text-[10.5px]">
            <div className="cursor-help rounded-md bg-panel/60 py-1" title="Closed = trades that were sold (finished). First number is this period, second is the previous period."><div className="text-faint">Closed</div><div className="num text-text">{d.period.closed}{prev != null ? <span className="text-faint"> / {d.previous.closed}</span> : null}</div></div>
            <div className="cursor-help rounded-md bg-panel/60 py-1" title="Won = share of closed trades that sold for more than they cost. First is this period, second is the previous period."><div className="text-faint">Won</div><div className="num text-text">{d.period.closed ? Math.round((d.period.wins / d.period.closed) * 100) : 0}%{prev != null && d.previous.closed ? <span className="text-faint"> / {Math.round((d.previous.wins / d.previous.closed) * 100)}%</span> : null}</div></div>
            <div className="cursor-help rounded-md bg-panel/60 py-1" title="Open = coins/stocks still held (not sold). This is how much they are up or down right now — not profit until sold, and it can change."><div className="text-faint">Open</div><div className={cx("num", d.unrealized >= 0 ? "text-up" : "text-down")}>{d.unrealized >= 0 ? "+" : "−"}{usd(Math.abs(d.unrealized))}</div></div>
          </div>
          <div className="mt-1 text-[10.5px] text-faint">All time: profit made <span className={Number(d.realized) >= 0 ? "text-up" : "text-down"}>{Number(d.realized) >= 0 ? "+" : "−"}{usd(Math.abs(Number(d.realized ?? 0)))}</span> (sold){Number(d.costSold) > 0 ? ` on ${usd(Number(d.costSold))} put in (${Number(d.realized) >= 0 ? "+" : "−"}${Math.abs((Number(d.realized) / Number(d.costSold)) * 100).toFixed(2)}%)` : ""} · with holdings {d.total >= 0 ? "+" : "−"}{usd(Math.abs(d.total))}{d.bots != null ? ` · ${d.bots} bot${d.bots === 1 ? "" : "s"}` : ""} · {usd(d.invested)} traded{d.open?.length ? ` · holding ${d.open.slice(0, 3).map((o: any) => o.symbol).join(", ")}` : ""}{label === "All" ? "" : ` · ${prevLabel ? "compared with the " + prevLabel : ""}`}</div>
        </>
      )}
    </div>
  );
}

/**
 * "What does this mean?" — the P&L in plain words: how much is real (sold) profit vs. paper gains on coins still held,
 * how much money went in, the return, and how it compares with the period before.
 */
function PnlExplain({ d, period, prevLabel, what }: { d: any; period: string; prevLabel: string; what: string }) {
  const [open, setOpen] = useState(false);
  const p = d.period ?? {}, real = Number(p.realized ?? 0), openU = Number(d.unrealized ?? 0), total = Number(p.pnl ?? 0);
  const bought = Number(p.bought ?? 0), losses = Math.max(0, (p.closed ?? 0) - (p.wins ?? 0));
  const ret = bought > 0 ? (real / bought) * 100 : null;
  const sgn = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;
  return (
    <div className="mt-1">
      <button onClick={() => setOpen((v) => !v)} className="text-[11px] text-accent-2 hover:underline" aria-expanded={open}>{open ? "Hide explanation" : "What does this mean?"}</button>
      {open && (
        <div className="mt-1 space-y-1.5 rounded-lg border border-line bg-bg-2/60 p-2.5 text-[11.5px] leading-snug text-muted">
          <p><b className="text-text">{sgn(total)} {period}</b> for {what.toLowerCase()} is two things added together:</p>
          <p>• <b className={real >= 0 ? "text-up" : "text-down"}>{sgn(real)} real profit</b> — from {p.closed ?? 0} trade{p.closed === 1 ? "" : "s"} that were sold ({p.wins ?? 0} won, {losses} lost). This is locked in.</p>
          <p>• <b className={openU >= 0 ? "text-up" : "text-down"}>{sgn(openU)} on coins still held</b> — what the {d.open?.length ?? 0} open position{d.open?.length === 1 ? "" : "s"} are up or down right now{d.openCost ? ` (bought for ${usd(d.openCost)}, worth ${usd(d.openValue)} now)` : ""}. It isn't profit until they're sold and can shrink. It covers everything still held, including coins bought before this period. Very small coins can show a price you couldn't actually sell at.</p>
          <p>• <b className="text-text">Money put in:</b> {usd(bought)} spent on buys {period}{d.openCost ? `; ${usd(d.openCost)} is still tied up in open positions` : ""}. All time: {usd(d.invested ?? 0)} traded in total (the same dollars get reused after each sale, so this is bigger than the money you actually have in).</p>
          {Number(p.fees ?? 0) > 0 && <p>• <b className="text-text">Fees paid:</b> {usd(Number(p.fees))} {period} — already taken out of the real profit above, so that's what you actually kept.</p>}
          {ret != null && <p>• <b className="text-text">Return:</b> real profit ÷ money spent {period} = <b className={ret >= 0 ? "text-up" : "text-down"}>{ret >= 0 ? "+" : ""}{ret.toFixed(2)}%</b>.</p>}
          {d.previous && <p>• <b className="text-text">Compared with the {prevLabel}:</b> that period made {sgn(d.previous.pnl)} in real profit from {d.previous.closed} sold trade{d.previous.closed === 1 ? "" : "s"}. The difference shown above also includes today's open positions, so it can look bigger than the real change.</p>}
          <p>• {d.paper ? "This is paper money (practice): no real money was made or lost." : "This includes real-money trades."}</p>
        </div>
      )}
    </div>
  );
}
