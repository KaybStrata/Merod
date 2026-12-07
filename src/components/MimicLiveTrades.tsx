"use client";
import { useApi } from "@/lib/api";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";

const ago = (t: string) => { const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000); return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
const px = (n: any) => (Number(n) >= 1 ? `$${Number(n).toFixed(2)}` : `$${Number(n).toPrecision(4)}`);
const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Mimic overview: the copied wallets' trades as they happen (refreshes every 5 s and on every new copy). */
export function MimicLiveTrades() {
  const { data, refresh } = useApi<any>("/api/copy", { refreshMs: 5000 });
  useRealtime((e) => { if (e.type === "copy") refresh(); });
  const events: any[] = (data?.events ?? []).slice(0, 15);
  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold">
        <span className="size-1.5 rounded-full bg-up pulse-dot" />Live mimic trades
        <span className="text-[11px] font-normal text-faint">their trade → what Merod did · updates every 5 s</span>
      </div>
      {!data ? <div className="text-[12px] text-faint">Loading…</div> : !events.length ? <div className="text-[12px] text-faint">No trades yet: the wallets you copy haven&apos;t traded since you started.</div> : (
        <ol className="divide-y divide-line/60 text-[12px]">
          {events.map((e) => {
            const filled = Number(e.your_qty) > 0;
            const pnl = Number(e.your_pnl ?? 0);
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5">
                <span className="w-14 shrink-0 text-[10.5px] text-faint">{ago(e.created_at)}</span>
                <span className="max-w-[160px] truncate text-muted" title={e.label}>{e.label}</span>
                <span className={e.side === "buy" ? "font-semibold text-up" : "font-semibold text-down"}>{String(e.side).toUpperCase()}</span>
                <span className="font-semibold">{e.symbol ?? "?"}</span>
                {e.leader_price && <span className="text-faint">@ {px(e.leader_price)}</span>}
                <span className="text-faint">→</span>
                {filled
                  ? <span className={cx("num", e.side === "sell" ? (pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted") : "text-text")}>
                      you {e.side === "sell" ? "sold" : "bought"}{e.copy_notional ? ` ${usd(Number(e.copy_notional))}` : ""} @ {px(e.your_price)}{e.side === "sell" ? ` · ${pnl >= 0 ? "+" : ""}${usd(pnl)}` : ""}
                    </span>
                  : <span className={e.status === "failed" ? "text-down" : "text-muted"} title={e.reason ?? ""}>{e.status === "pending_approval" ? "waiting for approval" : e.status === "waiting_profit" ? "⏳ waiting for profit (sells once above your cost)" : e.status}{e.reason ? `: ${String(e.reason).slice(0, 70)}` : ""}</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
