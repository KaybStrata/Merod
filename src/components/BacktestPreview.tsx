"use client";
import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { api } from "@/lib/api";
import { cx } from "@/components/ui";

const usd = (n: number) => `${n < 0 ? "−" : "+"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "Backtest before you activate": how this exact plan would have done on recent price history, in plain words. */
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
  const ret = Number(r?.returnPct ?? NaN), dd = Number(r?.maxDrawdownPct ?? NaN);
  const total = Number(r?.totalUsd ?? NaN), realized = Number(r?.realizedUsd ?? 0), unsold = Number(r?.unsoldUsd ?? 0);
  const coin = r?.symbol ?? "this coin";
  return (
    <div className="mt-2 rounded-lg border border-line bg-bg/40 px-2.5 py-2 text-[12px] leading-relaxed">
      <div className="flex items-center gap-1.5 font-semibold"><FlaskConical className="size-3.5 text-accent-2" />Test run on past prices</div>
      {!r ? <div className="text-faint">Running…</div>
        : !r.ok ? <div className="text-faint">{r.reason ?? "Not enough history to test this coin yet."}</div>
        : (
          <div className="mt-0.5 space-y-1 text-muted">
            {Number.isFinite(total) && (
              <p>
                If this plan had run on <b className="text-text">{coin}</b> over the last <b className="text-text">{r.days} day{r.days === 1 ? "" : "s"}</b> with ${Number(r.amount).toLocaleString()} per trade,
                you&apos;d be <b className={total >= 0 ? "text-up" : "text-down"}>{usd(total)}</b> ({ret >= 0 ? "+" : ""}{ret.toFixed(1)}%).
              </p>
            )}
            <p>
              It bought {r.buys} time{r.buys === 1 ? "" : "s"} and sold {r.sells} time{r.sells === 1 ? "" : "s"}
              {r.sells > 0 && <>: <b className="text-up">{r.wins} sold at a profit</b>{r.sells - r.wins > 0 && <>, <b className="text-down">{r.sells - r.wins} at a loss</b></>} (together <b className={realized >= 0 ? "text-up" : "text-down"}>{usd(realized)}</b>)</>}.
            </p>
            {r.heldAtEnd && Math.abs(unsold) >= 0.01 && (
              <p>
                At the end it was still holding {coin} it hadn&apos;t sold yet, which was <b className={unsold >= 0 ? "text-up" : "text-down"}>{usd(unsold)}</b> {unsold >= 0 ? "up" : "down"}.
                {realized > 0 && total < 0 && <> That&apos;s why every sale won but the total is still a loss: small wins of +{params?.take_profit_pct ?? "a few"}% each, then one coin that kept falling and never reached its sell price.</>}
              </p>
            )}
            {Number.isFinite(dd) && <p>Worst drop along the way: <b className="text-down">{Math.abs(dd).toFixed(1)}%</b> below its best point.</p>}
            <p className="text-[11px] text-faint">Only the first coin is tested; fees and slippage are included. Past prices don&apos;t promise future results.{params?.stop_loss_pct ? "" : " Tip: adding a stop-loss (e.g. “stop loss 5%”) caps how much one bad coin can lose."}</p>
          </div>
        )}
    </div>
  );
}
