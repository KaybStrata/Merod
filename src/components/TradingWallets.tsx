"use client";
import { useEffect, useState } from "react";
import { Wallet, Plus, Check } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

type Market = "crypto" | "stock";
type W = { id: string; name: string; balance: number };
type Choice = { walletId: string; name: string; balance: number } | null | undefined;
const LABEL: Record<Market, string> = { crypto: "Crypto", stock: "Stocks" };
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** One market's picker: Main cash · each e-wallet (balance) · + New wallet (name it). A $0 wallet offers "Add money". */
function MarketPicker({ scope, market, choice, wallets, onChange, compact }: { scope: string; market: Market; choice: Choice; wallets: W[]; onChange: (d: any) => void; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [add, setAdd] = useState("");
  const pick = async (walletId: string | null, newWalletName?: string) => {
    setBusy(walletId ?? (newWalletName ? "new" : "main"));
    try {
      const d = await api("/api/e-wallets/trading", { method: "POST", json: { scope, market, walletId, ...(newWalletName ? { newWalletName } : {}) } });
      onChange(d); setNaming(false); setName("");
      toast(`${LABEL[market]} buys now use ${d.choice ? d.choice.name : "main cash"}`, "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  };
  const fund = async () => {
    const amt = Number(add);
    if (!choice || !(amt > 0)) return;
    setBusy("fund");
    try {
      await api("/api/e-wallets/move", { method: "POST", json: { from: { trading: true }, to: { wallet: choice.walletId }, amount: amt } });
      const d = await api(`/api/e-wallets/trading?scope=${encodeURIComponent(scope)}`); onChange(d); setAdd("");
      toast(`Moved ${usd(amt)} into ${choice.name}`, "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  };
  const chip = (on: boolean) => cx("inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors duration-200 disabled:opacity-60",
    on ? "border-sky-400/70 bg-sky-400/15 text-sky-300" : "border-line text-muted hover:border-sky-400/40 hover:text-text");
  return (
    <div className={cx("flex flex-wrap items-center gap-1.5", compact ? "text-[11.5px]" : "")}>
      <span className="w-14 shrink-0 text-[11.5px] font-semibold text-faint">{LABEL[market]}</span>
      {wallets.map((w) => (
        <button key={w.id} disabled={!!busy} onClick={() => pick(w.id)} className={chip(choice?.walletId === w.id)}>
          {choice?.walletId === w.id && <Check className="size-3" />}{w.name} <span className="font-normal text-faint">{usd(w.balance)}</span>
        </button>
      ))}
      {naming ? (
        <span className="inline-flex items-center gap-1">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) pick(null, name.trim()); if (e.key === "Escape") setNaming(false); }}
            placeholder="Name it (e.g. Crypto pot)" maxLength={40} className="w-40 rounded-md border border-sky-400/50 bg-bg px-2 py-1 text-[12px] text-text focus:outline-none" />
          <button disabled={!name.trim() || !!busy} onClick={() => pick(null, name.trim())} className="rounded-md bg-sky-400 px-2 py-1 text-[12px] font-semibold text-black disabled:opacity-50">Create</button>
        </span>
      ) : (
        <button disabled={!!busy} onClick={() => setNaming(true)} className={chip(false)}><Plus className="size-3" />New wallet</button>
      )}
      <button disabled={!!busy} onClick={() => pick(null)} className={chip(choice === null)}>{choice === null && <Check className="size-3" />}Main cash</button>
      {choice && choice.balance < 1 && (
        <span className="fade-up inline-flex items-center gap-1 text-[11.5px] text-warn">
          {choice.name} is empty: add <input value={add} onChange={(e) => setAdd(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="$" className="w-16 rounded-md border border-line bg-bg px-1.5 py-0.5 text-text" />
          <button disabled={!Number(add) || !!busy} onClick={fund} className="rounded-md border border-warn/50 px-2 py-0.5 font-semibold hover:bg-warn/10 disabled:opacity-50">from main cash</button>
        </span>
      )}
    </div>
  );
}

/** "Which wallet pays?" strip for a place (Talk mode = scope "talk", AllSee tab N = "allsee:N"). */
export function TradingWallets({ scope, title, compact, className }: { scope: string; title?: string; compact?: boolean; className?: string }) {
  const r = useApi<any>(`/api/e-wallets/trading?scope=${encodeURIComponent(scope)}`);
  const [d, setD] = useState<any>(null);
  useEffect(() => { if (r.data) setD(r.data); }, [r.data]);
  if (!d) return null;
  const unset = (["crypto", "stock"] as Market[]).filter((m) => d.choices[m] === undefined);
  return (
    <div className={cx("rounded-xl border bg-panel p-3", unset.length ? "border-sky-400/50" : "border-line", className)}>
      <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold"><Wallet className="size-3.5 text-sky-300" />{title ?? "Which wallet pays for buys"}
        {unset.length > 0 && <span className="ml-1 rounded bg-sky-400/15 px-1.5 text-[10.5px] font-semibold text-sky-300">pick one</span>}</div>
      <div className="space-y-1.5">{(["crypto", "stock"] as Market[]).map((m) => <MarketPicker key={m} scope={scope} market={m} choice={d.choices[m]} wallets={d.wallets} onChange={setD} compact={compact} />)}</div>
      <p className="mt-1.5 text-[10.5px] text-faint">Buys take money from the picked e-wallet, not your main cash; when they sell, the money goes back to it. Paper money only.</p>
    </div>
  );
}

/** The question in a chat reply ("Which wallet should pay?"): pick for each market asked, then the request runs again. */
export function WalletPickCard({ card, onRetry }: { card: { scope: string; markets: Market[]; wallets: W[]; retry?: string }; onRetry?: (text: string) => void }) {
  const [d, setD] = useState<any>({ choices: { crypto: undefined, stock: undefined }, wallets: card.wallets });
  const [sent, setSent] = useState(false);
  // Done once each market has a pick that can pay (main cash, or a wallet with money in it).
  const done = card.markets.every((m) => d.choices[m] === null || (d.choices[m] && d.choices[m].balance >= 1));
  useEffect(() => { if (done && card.retry && !sent && onRetry) { setSent(true); onRetry(card.retry); } }, [done, card.retry, sent, onRetry]);
  return (
    <div className="fade-up mt-2 rounded-xl border border-sky-400/50 bg-sky-400/[0.05] p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[12.5px] font-semibold"><Wallet className="size-3.5 text-sky-300" />Which wallet pays?</div>
      <div className="space-y-1.5">{card.markets.map((m) => <MarketPicker key={m} scope={card.scope} market={m} choice={d.choices[m]} wallets={d.wallets} onChange={setD} />)}</div>
      {done && <p className="mt-2 text-[11.5px] text-up">✓ Saved{card.retry ? ", running your request now…" : ". Change it any time on this page."}</p>}
    </div>
  );
}
