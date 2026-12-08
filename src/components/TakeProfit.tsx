"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

const money = (n: number) => `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inp = "rounded-lg border border-line bg-bg-2 px-2.5 py-1.5 text-[12.5px] outline-none focus:border-accent/60";

/** Profit you can take as cash: realized profit from sales per kind of trading, what's already in e-wallets, and a Take button. */
export function TakeProfit({ wallets, onDone, only, compact }: { wallets: any[]; onDone?: () => void; only?: string; compact?: boolean }) {
  const toast = useToast();
  const { data, refresh } = useApi<any>("/api/e-wallets/take", { refreshMs: 20_000 });
  const [wallet, setWallet] = useState(""), [amount, setAmount] = useState(""), [busy, setBusy] = useState<string | null>(null);
  const rows: any[] = (data?.sources ?? []).filter((x: any) => (only ? x.source === only : x.realized !== 0));
  const sum = rows.reduce((a, x) => a + x.canTake, 0);
  const can = Math.min(sum, data?.freeCash ?? 0);
  const w = wallet || wallets[0]?.id || "";
  async function take(source: string | null, key: string) {
    if (!w) return toast("Create an e-wallet first", "down");
    setBusy(key);
    try {
      const r: any = await api("/api/e-wallets/take", { method: "POST", json: { walletId: w, source, amount: amount ? Number(amount) : null } });
      toast(`Took ${money(r.amount)} into ${r.wallet}`, "up"); setAmount(""); await refresh(); onDone?.();
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  return (
    <section className={cx("rounded-2xl border border-up/30 bg-panel p-4", compact && "rounded-xl p-3")}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-wide text-faint">{only ? "AllSee profit you can take as cash" : "Profit you can take as cash"}</div>
          <div className="num text-[1.5rem] font-semibold text-up">{data ? money(can) : "…"}</div>
          {data && can < sum && <div className="text-[11px] text-muted">capped at your free trading cash ({money(data.freeCash)}); the rest is in holdings</div>}
        </div>
        <div className="ml-auto flex flex-wrap items-end gap-2 text-[12px]">
          {wallets.length ? (
            <>
              <label className="text-[11px] text-muted">Into<select value={w} onChange={(e) => setWallet(e.target.value)} className={cx(inp, "mt-0.5 block")}>{wallets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="text-[11px] text-muted">Amount (blank = all)<input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={money(can)} className={cx(inp, "mt-0.5 block w-28")} /></label>
              <button onClick={() => void take(only ?? null, "all")} disabled={!!busy || can < 0.01} className="rounded-lg bg-up/20 px-3 py-1.5 font-semibold text-up hover:bg-up/30 disabled:opacity-50">{busy === "all" ? "Taking…" : `Take ${amount ? money(Number(amount)) : money(can)}`}</button>
            </>
          ) : <span className="text-[12px] text-muted">Create an e-wallet{only ? " (type “create an e-wallet called Savings” in the AllSee box)" : " above"} to take profit into it.</span>}
        </div>
      </div>
      {!compact && rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wide text-faint"><tr><th className="py-1">Made by</th><th className="text-right">Profit from sales</th><th className="text-right">Already in e-wallets</th><th className="text-right">You can take</th><th /></tr></thead>
            <tbody className="divide-y divide-line/60">
              {rows.map((x) => (
                <tr key={x.source}>
                  <td className="py-1.5 font-semibold">{x.label} <span className="text-[10.5px] font-normal text-faint">{x.sells} sales</span></td>
                  <td className={cx("num text-right", x.realized >= 0 ? "text-up" : "text-down")}>{x.realized >= 0 ? "+" : "−"}{money(Math.abs(x.realized))}</td>
                  <td className="num text-right text-muted">{money(x.taken)}</td>
                  <td className="num text-right font-semibold text-up">{money(x.canTake)}</td>
                  <td className="text-right">{wallets.length > 0 && <button onClick={() => void take(x.source, x.source)} disabled={!!busy || x.canTake < 0.01} className="rounded-md border border-up/40 px-2 py-0.5 text-[11px] font-semibold text-up hover:bg-up/10 disabled:opacity-40">{busy === x.source ? "…" : "Take"}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-faint">Profit from sales = what sold trades made after fees (losses subtracted), paper money. Taking it moves that cash out of trading into the e-wallet so it isn't traded again. Coins and stocks you still hold aren&apos;t profit until sold. Real-money profit stays at your broker. You can also type “how much profit can I take?” or “take my profit to Savings”.</p>
    </section>
  );
}
