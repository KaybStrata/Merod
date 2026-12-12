"use client";
import { useState } from "react";
import Link from "next/link";
import { Banknote, ChevronDown } from "lucide-react";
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
export function TakeProfit({ wallets: given, onDone, only: only0, compact, variant, className, allsee }: { wallets?: any[]; onDone?: () => void; only?: string; compact?: boolean; variant?: "full" | "compact" | "slim"; className?: string;
  /** On an AllSee tab: only that tab's sales (so it matches the tab's P&L card). */
  allsee?: number }) {
  const only = allsee ? `allsee:${allsee}` : only0;
  const toast = useToast();
  const v = variant ?? (compact ? "compact" : "full");
  const { data, refresh } = useApi<any>(allsee ? `/api/e-wallets/take?allsee=${allsee}` : "/api/e-wallets/take", { refreshMs: 20_000 });
  const ew = useApi<any>(given ? null : "/api/e-wallets", { refreshMs: 60_000 });
  const wallets: any[] = given ?? ew.data?.wallets ?? [];
  const [wallet, setWallet] = useState(""), [amount, setAmount] = useState(""), [busy, setBusy] = useState<string | null>(null);
  const rows: any[] = (data?.sources ?? []).filter((x: any) => (only ? x.source === only : x.realized !== 0));
  const sum = rows.reduce((a, x) => a + x.canTake, 0);
  const can = Math.min(sum, data?.freeCash ?? 0);
  const w = wallet || wallets[0]?.id || "";
  const what = only ? `${rows[0]?.label ?? LABEL[only] ?? only} profit` : "Profit";
  const foldKey = `merod-take-fold-${only ?? "all"}-${v}`;
  const [folded, setFolded] = useState<boolean>(() => { try { const v = localStorage.getItem(foldKey); return v === null ? window.innerWidth < 640 && v !== "0" : v === "1"; } catch { return false; } });
  const fold = () => { const n = !folded; setFolded(n); try { localStorage.setItem(foldKey, n ? "1" : "0"); } catch { /* ignore */ } };
  const foldBtn = (
    <button type="button" onClick={fold} aria-expanded={!folded} title={folded ? "Show" : "Fold"} className="ml-auto rounded-md p-0.5 text-sky-300/80 hover:bg-sky-400/10 hover:text-sky-300">
      <ChevronDown className={cx("size-4 transition-transform", !folded && "rotate-180")} />
    </button>
  );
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
  const picker = <WalletPicker wallets={wallets} value={w} small={v === "slim"} onPick={setWallet} onCreated={(id) => { setWallet(id); ew.refresh(); onDone?.(); }} />;

  if (v === "slim") return (
    <div className={cx("border-sky-400/30 bg-sky-400/[0.06]", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Banknote className="size-4 shrink-0 text-sky-300" />
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-sky-300/80">{what} you can take as cash{folded && data ? <span className="num ml-1.5 text-[12px] normal-case text-sky-300">{money(can)}</span> : null}</div>
          {!folded && <div className="num text-[15px] font-semibold text-sky-300">{data ? money(can) : "…"}</div>}
          {!folded && data && <Why rows={rows} can={can} sum={sum} freeCash={data.freeCash} />}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {!folded && <>{picker}{wallets.length > 0 && takeBtn("px-2 py-1 text-[11.5px]")}</>}
          {foldBtn}
        </div>
      </div>
    </div>
  );

  return (
    <section className={cx("rounded-2xl border border-sky-400/40 bg-sky-400/[0.05] p-4", v === "compact" && "rounded-xl p-3", className)}>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-300/80"><Banknote className="size-3.5" />{what} you can take as cash{folded && data ? <span className="num ml-1 text-[13px] normal-case text-sky-300">{money(can)}</span> : null}</div>
          {!folded && <div className="num text-[1.5rem] font-semibold text-sky-300">{data ? money(can) : "…"}</div>}
          {!folded && data && <Why rows={rows} can={can} sum={sum} freeCash={data.freeCash} />}
        </div>
        {folded && foldBtn}
        {!folded && <div className="ml-auto flex flex-wrap items-end gap-2 text-[12px]">
          <div className="text-[11px] text-muted">Into<div className="mt-0.5">{picker}</div></div>
          {wallets.length ? (
            <>
              <label className="text-[11px] text-muted">Amount (blank = all)<input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={money(can)} className={cx(inp, "mt-0.5 block w-28")} /></label>
              {takeBtn()}
            </>
          ) : <span className="text-[12px] text-muted">Make an e-wallet with “Into” to take profit into it.</span>}
        </div>}
        {!folded && <div className="self-start">{foldBtn}</div>}
      </div>
      {!folded && v === "full" && rows.length > 0 && (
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
      {!folded && <p className="mt-2 text-[11px] text-faint">{v === "full" ? "Profit from sales = what sold trades made after fees (losses subtracted), paper money. Taking it moves that cash out of trading into the e-wallet so it isn't traded again. Coins and stocks you still hold aren't profit until sold. Real-money profit stays at your broker. " : "Sold-trade profit after fees, minus what's already in e-wallets. "}You can also type “how much profit can I take?” or “take my profit to Savings”.</p>}
    </section>
  );
}

/** The math behind the number: profit made from sales − already in e-wallets (profit rules move it there on their own) = what's left. */
function Why({ rows, can, sum, freeCash }: { rows: any[]; can: number; sum: number; freeCash: number }) {
  const pos = rows.filter((x) => x.realized > 0);
  const made = pos.reduce((a, x) => a + x.realized, 0), taken = pos.reduce((a, x) => Math.min(a + x.taken, a + x.realized), 0);
  const losing = rows.filter((x) => x.realized < 0).map((x) => x.label);
  if (!rows.length) return <div className="text-[11px] text-muted">No sales yet, so no profit to take.</div>;
  if (!rows.some((x) => x.realized > 0)) return <div className="text-[11px] text-muted">Sales so far are at a net loss, so there's no profit to take yet.</div>;
  return (
    <div className="text-[11px] text-muted">
      made <span className="text-up">+{money(made)}</span> from sales{pos.length ? ` (${pos.map((x) => x.label).join(", ")})` : ""}, all time{rows.length === 1 && rows[0].realized24h != null ? <> (last 24h <span className={rows[0].realized24h >= 0 ? "text-up" : "text-down"}>{rows[0].realized24h >= 0 ? "+" : "−"}{money(Math.abs(rows[0].realized24h))}</span>)</> : null} · <span className="text-sky-300">{money(taken)}</span> already taken
      {losing.length > 0 && <> · {losing.join(", ")} {losing.length === 1 ? "is" : "are"} at a net loss, so nothing to take there</>}
      {can < 0.01 && taken > 0 && made > 0 && taken >= made - 0.01 ? <> · all of it was already moved by your e-wallet profit rules (see E-wallets)</> : null}
      {can < sum - 0.01 ? <> · capped at your free trading cash ({money(freeCash)})</> : null}
    </div>
  );
}

/** Foldable e-wallet picker: choose any of your e-wallets (with balances) or create and name a new one right here. */
function WalletPicker({ wallets, value, onPick, onCreated, small }: { wallets: any[]; value: string; onPick: (id: string) => void; onCreated: (id: string) => void; small?: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(false), [name, setName] = useState(""), [busy, setBusy] = useState(false);
  const cur = wallets.find((x) => x.id === value);
  async function create() {
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    try { const r: any = await api("/api/e-wallets", { method: "POST", json: { name: n } }); toast(`E-wallet “${r.wallet.name}” created`, "up"); setName(""); setOpen(false); onCreated(r.wallet.id); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className={cx("inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-bg-2 font-semibold text-text hover:border-sky-400/70", small ? "px-2 py-1 text-[11.5px]" : "px-2.5 py-1.5 text-[12.5px]")}>
        {cur ? cur.name : wallets.length ? "Pick an e-wallet" : "+ New e-wallet"}<ChevronDown className={cx("size-3.5 text-sky-300 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-xl border border-sky-400/40 bg-panel p-2 shadow-xl">
          {wallets.length > 0 && (
            <ol className="mb-2 max-h-48 space-y-0.5 overflow-y-auto text-[12px]">
              {wallets.map((x) => (
                <li key={x.id}>
                  <button type="button" onClick={() => { onPick(x.id); setOpen(false); }}
                    className={cx("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-sky-400/10", x.id === value && "bg-sky-400/15 text-sky-300")}>
                    <span className="min-w-0 flex-1 truncate font-semibold">{x.name}</span>
                    <span className="num text-[11px] text-muted">{money(x.balance)}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
          <div className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">New e-wallet</div>
          <div className="mt-1 flex gap-1">
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void create(); }} placeholder="Savings, Taxes, Trip…" maxLength={40}
              className="min-w-0 flex-1 rounded-md border border-sky-400/30 bg-bg px-2 py-1 text-[12px] outline-none focus:border-sky-400/70" />
            <button type="button" onClick={() => void create()} disabled={busy || !name.trim()} className="rounded-md bg-sky-400/20 px-2 py-1 text-[12px] font-semibold text-sky-300 hover:bg-sky-400/30 disabled:opacity-50">{busy ? "…" : "Create"}</button>
          </div>
          <Link href="/e-wallets" className="mt-1.5 inline-block text-[11px] text-sky-300 hover:underline">Manage e-wallets →</Link>
        </div>
      )}
    </div>
  );
}
