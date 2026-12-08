"use client";
import { useState } from "react";
import Link from "next/link";
import { Banknote } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

const money = (n: number) => `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inp = "rounded-lg border border-sky-400/30 bg-bg-2 px-2.5 py-1.5 text-[12.5px] outline-none focus:border-sky-400/70";
const LABEL: Record<string, string> = { allsee: "AllSee", copy: "Mimic", auto: "Auto trading", bot: "Bots", agent: "Agents", auton: "Auton", prompt: "Prompt trades", manual: "Manual trades" };

/**
 * "Profit you can take as cash" (sky blue, everywhere it's useful): realized profit from sales, minus what's already in
 * e-wallets, capped at free trading cash, with a Take button into any e-wallet. `only` limits it to one kind of trading
 * (allsee, copy, bot, auton…). `variant`: "full" (with the per-source table), "compact" (a card) or "slim" (a side-panel row).
 */
export function TakeProfit({ wallets: given, onDone, only, compact, variant, className }: { wallets?: any[]; onDone?: () => void; only?: string; compact?: boolean; variant?: "full" | "compact" | "slim"; className?: string }) {
  const toast = useToast();
  const v = variant ?? (compact ? "compact" : "full");
  const { data, refresh } = useApi<any>("/api/e-wallets/take", { refreshMs: 20_000 });
  const ew = useApi<any>(given ? null : "/api/e-wallets", { refreshMs: 60_000 });
  const wallets: any[] = given ?? ew.data?.wallets ?? [];
  const [wallet, setWallet] = useState(""), [amount, setAmount] = useState(""), [busy, setBusy] = useState<string | null>(null);
  const rows: any[] = (data?.sources ?? []).filter((x: any) => (only ? x.source === only : x.realized !== 0));
  const sum = rows.reduce((a, x) => a + x.canTake, 0);
  const can = Math.min(sum, data?.freeCash ?? 0);
  const w = wallet || wallets[0]?.id || "";
  const what = only ? `${LABEL[only] ?? only} profit` : "Profit";
  async function take(source: string | null, key: string) {
    if (!w) return toast("Create an e-wallet first (E-wallets page, or type “create an e-wallet called Savings”)", "down");
    setBusy(key);
    try {
      const r: any = await api("/api/e-wallets/take", { method: "POST", json: { walletId: w, source, amount: amount ? Number(amount) : null } });
      toast(`Took ${money(r.amount)} into ${r.wallet}`, "up"); setAmount(""); await refresh(); ew.refresh(); onDone?.();
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  const takeBtn = (cls = "") => (
    <button onClick={() => void take(only ?? null, "all")} disabled={!!busy || can < 0.01 || !wallets.length}
      className={cx("rounded-lg bg-sky-400/20 px-3 py-1.5 text-[12px] font-semibold text-sky-300 hover:bg-sky-400/30 disabled:opacity-50", cls)}>
      {busy === "all" ? "Taking…" : `Take ${amount ? money(Number(amount)) : money(can)}`}
    </button>
  );
  const picker = wallets.length > 1 && (
    <select value={w} onChange={(e) => setWallet(e.target.value)} className={cx(inp, v === "slim" && "px-1.5 py-1 text-[11.5px]")} aria-label="Into which e-wallet">
      {wallets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </select>
  );

  if (v === "slim") return (
    <div className={cx("border-sky-400/30 bg-sky-400/[0.06]", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Banknote className="size-4 shrink-0 text-sky-300" />
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-sky-300/80">{what} you can take as cash</div>
          <div className="num text-[15px] font-semibold text-sky-300">{data ? money(can) : "…"}</div>
          {data && <Why rows={rows} can={can} sum={sum} freeCash={data.freeCash} />}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {wallets.length ? <>{picker}{takeBtn("px-2 py-1 text-[11.5px]")}</> : <Link href="/e-wallets" className="text-[11px] text-sky-300 hover:underline">Make an e-wallet →</Link>}
        </div>
      </div>
    </div>
  );

  return (
    <section className={cx("rounded-2xl border border-sky-400/40 bg-sky-400/[0.05] p-4", v === "compact" && "rounded-xl p-3", className)}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-300/80"><Banknote className="size-3.5" />{what} you can take as cash</div>
          <div className="num text-[1.5rem] font-semibold text-sky-300">{data ? money(can) : "…"}</div>
          {data && <Why rows={rows} can={can} sum={sum} freeCash={data.freeCash} />}
        </div>
        <div className="ml-auto flex flex-wrap items-end gap-2 text-[12px]">
          {wallets.length ? (
            <>
              <label className="text-[11px] text-muted">Into<span className="mt-0.5 block">{picker || <span className={cx(inp, "inline-block")}>{wallets[0].name}</span>}</span></label>
              <label className="text-[11px] text-muted">Amount (blank = all)<input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={money(can)} className={cx(inp, "mt-0.5 block w-28")} /></label>
              {takeBtn()}
            </>
          ) : <span className="text-[12px] text-muted">Create an e-wallet (<Link href="/e-wallets" className="text-sky-300 hover:underline">E-wallets page</Link>, or type “create an e-wallet called Savings”) to take profit into it.</span>}
        </div>
      </div>
      {v === "full" && rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wide text-faint"><tr><th className="py-1">Made by</th><th className="text-right">Profit from sales</th><th className="text-right">Already in e-wallets</th><th className="text-right">You can take</th><th /></tr></thead>
            <tbody className="divide-y divide-line/60">
              {rows.map((x) => (
                <tr key={x.source}>
                  <td className="py-1.5 font-semibold">{x.label} <span className="text-[10.5px] font-normal text-faint">{x.sells} sales</span></td>
                  <td className={cx("num text-right", x.realized >= 0 ? "text-up" : "text-down")}>{x.realized >= 0 ? "+" : "−"}{money(Math.abs(x.realized))}</td>
                  <td className="num text-right text-muted">{money(x.taken)}</td>
                  <td className="num text-right font-semibold text-sky-300">{money(x.canTake)}</td>
                  <td className="text-right">{wallets.length > 0 && <button onClick={() => void take(x.source, x.source)} disabled={!!busy || x.canTake < 0.01} className="rounded-md border border-sky-400/50 px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-400/10 disabled:opacity-40">{busy === x.source ? "…" : "Take"}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-[11px] text-faint">{v === "full" ? "Profit from sales = what sold trades made after fees (losses subtracted), paper money. Taking it moves that cash out of trading into the e-wallet so it isn't traded again. Coins and stocks you still hold aren't profit until sold. Real-money profit stays at your broker. " : "Sold-trade profit after fees, minus what's already in e-wallets. "}You can also type “how much profit can I take?” or “take my profit to Savings”.</p>
    </section>
  );
}

/** The math behind the number: profit made from sales − already in e-wallets (profit rules move it there on their own) = what's left. */
function Why({ rows, can, sum, freeCash }: { rows: any[]; can: number; sum: number; freeCash: number }) {
  const made = rows.reduce((a, x) => a + x.realized, 0), taken = rows.reduce((a, x) => a + x.taken, 0);
  if (!rows.length) return <div className="text-[11px] text-muted">No sales yet, so no profit to take.</div>;
  return (
    <div className="text-[11px] text-muted">
      made <span className={made >= 0 ? "text-up" : "text-down"}>{made >= 0 ? "+" : "−"}{money(Math.abs(made))}</span> from sales · <span className="text-sky-300">{money(taken)}</span> already in your e-wallets
      {can < 0.01 && taken > 0 && made > 0 && taken >= made - 0.01 ? <> · all of it was already moved by your e-wallet profit rules (see E-wallets)</> : null}
      {can < sum - 0.01 ? <> · capped at your free trading cash ({money(freeCash)})</> : null}
    </div>
  );
}
