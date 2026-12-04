"use client";
import Link from "next/link";
import { CheckCircle2, AlertTriangle } from "lucide-react";
import { useApi } from "@/lib/api";
import { MoneyBadge, TRADING_CATS } from "@/components/MoneyBadge";

const EXCHANGES = new Set(["coinbase_advanced", "kraken", "gemini", "bitstamp", "cryptocom", "binance_us", "okx_us"]);

/**
 * Real money APIs at a glance: which live keys/accounts are linked and working, and which need attention
 * (saved but untested, failing, or keys without a connected trading account — or an account without working keys).
 */
export function RealApiList() {
  const keys = useApi<any>("/api/me/keys");
  const accts = useApi<any>("/api/wallet/accounts");
  if (!keys.data || !accts.data) return <div className="h-24 animate-pulse rounded-2xl bg-panel-2" />;
  const providers: any[] = keys.data.providers ?? [];
  const name = (id: string) => providers.find((p) => p.id === id)?.name ?? id;
  const cat = (id: string) => providers.find((p) => p.id === id)?.category;
  // One entry per provider (live keys only), best status wins.
  const live = new Map<string, any>();
  for (const k of keys.data.keys ?? []) {
    if (k.environment !== "production" || !TRADING_CATS.has(cat(k.provider_id))) continue;
    const cur = live.get(k.provider_id);
    if (!cur || (cur.status !== "connected" && k.status === "connected") || (k.status === "error" && cur.status !== "connected")) live.set(k.provider_id, k);
  }
  const realAccts: any[] = (accts.data.accounts ?? []).filter((a: any) => a.status === "active" && a.kind !== "paper" && a.environment !== "sandbox" && !a.watch_only);
  const linked: { title: string; detail: string }[] = [], attention: { title: string; detail: string; fix: string; href: string }[] = [];
  for (const [pid, k] of live) {
    const acct = realAccts.find((a) => a.provider_id === pid);
    if (k.status === "error" || k.status === "failed") attention.push({ title: name(pid), detail: `Key check failed${k.last_error ? `: ${String(k.last_error).slice(0, 120)}` : ""}.`, fix: "Paste fresh live keys and test", href: "#keys" });
    else if (k.status !== "connected") attention.push({ title: name(pid), detail: "Live keys saved but not tested yet.", fix: "Press “Test my keys”", href: "#keys" });
    else if (!acct && (cat(pid) === "stock_execution" || EXCHANGES.has(pid))) attention.push({ title: name(pid), detail: "Live keys work, but no trading account is connected, so nothing can trade there yet.", fix: "Connect it in Wallet & Funding", href: "/wallet" });
    else linked.push({ title: name(pid), detail: acct ? `Keys tested OK · trading account: ${acct.label}` : "Keys tested OK" });
  }
  // Real accounts that trade without keys (wallets) or whose keys are missing.
  for (const a of realAccts) {
    if (live.has(a.provider_id)) continue;
    if (a.kind === "wallet") linked.push({ title: a.label, detail: `Real wallet${a.network ? ` on ${a.network}` : ""} · trades are signed by your wallet` });
    else if (a.byo_keys) attention.push({ title: a.label, detail: "Trading account connected, but its live keys are missing or were removed.", fix: "Add the live keys again", href: "#keys" });
    else linked.push({ title: a.label, detail: `Real ${a.kind} account` });
  }
  return (
    <section className="grid gap-3 md:grid-cols-2">
      <div className="rounded-2xl border-2 border-warn/50 bg-warn-soft/20 p-4">
        <div className="mb-2 flex items-center gap-2"><AlertTriangle className="size-4 text-warn" /><h3 className="font-semibold">Needs attention</h3><span className="ml-auto text-[12px] text-muted">{attention.length}</span></div>
        <ul className="space-y-2">
          {attention.map((x) => (
            <li key={x.title + x.detail} className="rounded-xl border border-warn/30 bg-bg-2/60 px-3 py-2 text-[12.5px]">
              <div className="flex items-center gap-2 font-medium"><MoneyBadge kind="real" />{x.title}</div>
              <p className="mt-0.5 text-muted">{x.detail}</p>
              {x.href.startsWith("#") ? <a href={x.href} className="text-[12px] text-accent-2 hover:underline">{x.fix} →</a> : <Link href={x.href} className="text-[12px] text-accent-2 hover:underline">{x.fix} →</Link>}
            </li>
          ))}
          {!attention.length && <li className="text-[12.5px] text-muted">Nothing needs attention.</li>}
        </ul>
      </div>
      <div className="rounded-2xl border-2 border-up/40 bg-up/5 p-4">
        <div className="mb-2 flex items-center gap-2"><CheckCircle2 className="size-4 text-up" /><h3 className="font-semibold">Linked &amp; working</h3><span className="ml-auto text-[12px] text-muted">{linked.length}</span></div>
        <ul className="space-y-2">
          {linked.map((x) => (
            <li key={x.title + x.detail} className="rounded-xl border border-up/25 bg-bg-2/60 px-3 py-2 text-[12.5px]">
              <div className="flex items-center gap-2 font-medium"><MoneyBadge kind="real" />{x.title}</div>
              <p className="mt-0.5 text-muted">{x.detail}</p>
            </li>
          ))}
          {!linked.length && <li className="text-[12.5px] text-muted">No real-money APIs linked yet. Add live keys below (💵 Real money) or connect a wallet in <Link href="/wallet" className="underline">Wallet & Funding</Link>.</li>}
        </ul>
      </div>
    </section>
  );
}
