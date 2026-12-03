"use client";
import Link from "next/link";
import { useApi } from "@/lib/api";
import { cx } from "@/components/ui";

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Options side of the activity bar: contracts you hold (value, P&L, days left) and recent option trades. */
export function OptionsPanel({ wide = true }: { wide?: boolean }) {
  const { data } = useApi<any>("/api/options", { refreshMs: 8000 });
  const pos: any[] = data?.positions ?? [], trades: any[] = data?.trades ?? [];
  return (
    <div className={wide ? "min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[12.5px]" : "shrink-0 px-4 py-3 text-[12.5px]"}>
      <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Contracts you hold</div>
      {!pos.length && <div className="mb-3 text-muted">No options yet. Try “buy 1 AAPL call expiring next month”, “buy $300 of SPY puts 5% OTM” or “make a bot that trades NVDA calls on dips”.</div>}
      {pos.map((p) => (
        <Link key={p.id} href={`/terminal/${p.id}`} className="mb-1.5 block rounded-lg border border-line px-3 py-2 hover:border-accent/50"
          title={`${p.contracts} contract(s) × 100 shares. Worth ${usd(p.value)} now vs ${usd(p.cost)} paid. ${p.underlying} is ${p.underlyingPrice != null ? usd(Number(p.underlyingPrice)) : "?"}; ${p.daysLeft ?? "?"} days to expiry. Priced with Black-Scholes (paper).`}>
          <div className="flex items-baseline justify-between gap-2"><span className="truncate font-medium">{p.name}</span><span className={cx("shrink-0 font-semibold", p.pnl >= 0 ? "text-up" : "text-down")}>{p.pnl >= 0 ? "+" : ""}{usd(p.pnl)}</span></div>
          <div className="text-[11px] text-muted">{p.contracts} × {usd(p.price)} = {usd(p.value)} · paid {usd(p.cost)} · {p.daysLeft ?? "?"}d left</div>
        </Link>
      ))}
      <div className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-faint">Option trades</div>
      {!trades.length && <div className="text-muted">None yet.</div>}
      {trades.map((t) => (
        <div key={t.id} className="flex items-baseline justify-between gap-2 border-b border-line/60 py-1.5">
          <span className="min-w-0 truncate"><span className={t.side === "buy" ? "text-up" : "text-down"}>{t.side === "buy" ? "Bought" : "Sold"}</span> {t.contracts || ""} {t.name}{t.price != null ? ` @ ${usd(t.price)}` : ""} <span className="text-faint">· {t.source}{t.status !== "filled" ? ` · ${t.status}` : ""}</span></span>
          {t.pnl != null && <span className={cx("shrink-0", t.pnl >= 0 ? "text-up" : "text-down")}>{t.pnl >= 0 ? "+" : ""}{usd(t.pnl)}</span>}
        </div>
      ))}
    </div>
  );
}
