"use client";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { api } from "@/lib/api";
import { cx } from "@/components/ui";

/** "Backtest before you activate": how this exact plan would have done on recent price history. */
export function BacktestPreview({ strategyId, assetId, params }: { strategyId?: string; assetId?: string; params?: any }) {
  const [r, setR] = useState<any>(null);
  const key = JSON.stringify([strategyId, assetId, params]);
  useEffect(() => {
    if (!strategyId || !assetId) return;
    let live = true;
    api<any>("/api/bots/backtest-plan", { method: "POST", json: { strategyId, assetId, params: params ?? {} } }).then((x) => live && setR(x)).catch(() => live && setR({ ok: false, reason: "Backtest unavailable" }));
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!strategyId || !assetId) return null;
  const m = r?.metrics ?? r;
  const ret = Number(m?.returnPct ?? m?.return_pct ?? NaN), wr = m?.winRate == null ? NaN : Number(m.winRate), dd = Number(m?.maxDrawdownPct ?? m?.max_drawdown_pct ?? NaN);
  return (
    <div className="mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2 text-[11.5px]">
      <div className="flex items-center gap-1.5 font-semibold"><FlaskConical className="size-3.5 text-accent-2" />Backtest on recent history</div>
      {!r ? <div className="text-faint">Running…</div>
        : !r.ok ? <div className="text-faint">{r.reason ?? "Not enough history to backtest this coin yet."}</div>
        : <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-muted">
            {Number.isFinite(ret) && <span>Return <b className={cx(ret >= 0 ? "text-up" : "text-down")}>{ret >= 0 ? "+" : ""}{ret.toFixed(2)}%</b></span>}
            {Number.isFinite(wr) && <span>Won <b className="text-text">{(wr > 1 ? wr : wr * 100).toFixed(0)}%</b></span>}
            <span>Trades <b className="text-text">{r.tradeCount ?? m?.trades ?? 0}</b></span>
            {Number.isFinite(dd) && <span>Worst drop <b className="text-down">{Math.abs(dd).toFixed(1)}%</b></span>}
            <span className="text-faint">past results don't guarantee future ones</span>
          </div>}
    </div>
  );
}
