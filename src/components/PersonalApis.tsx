"use client";
import Link from "next/link";
import { Building2, Bitcoin, Link2, Database, UserRound, ArrowDown, Wallet } from "lucide-react";
import { useApi } from "@/lib/api";
import { useShell } from "@/components/shell/context";
import { cx } from "@/components/ui";
import { MoneyBadge, moneyKind, TRADING_CATS } from "@/components/MoneyBadge";

const GROUPS = [
  { title: "Stock brokers", icon: Building2, cats: ["stock_execution"] },
  { title: "Crypto exchanges", icon: Bitcoin, cats: ["crypto_exchange"] },
  { title: "On-chain swaps", icon: Link2, cats: ["crypto_execution"] },
  { title: "Market data, wallets & AI", icon: Database, cats: ["market_data", "blockchain_infra", "wallet", "ai"] },
];
const ST: Record<string, [string, string]> = {
  connected: ["Working", "bg-up-soft text-up"], saved: ["Saved · untested", "bg-accent-soft text-accent-2"], untested: ["Saved · untested", "bg-accent-soft text-accent-2"],
  failed: ["Key check failed", "bg-down-soft text-down"], error: ["Key check failed", "bg-down-soft text-down"],
};

/**
 * MY PERSONAL TRADING APIs: the keys you pasted for YOUR OWN accounts (never used for Merod or other users),
 * grouped like the platform section, plus the trading accounts connected from them.
 */
export function PersonalApis() {
  const { user } = useShell();
  const owner = user.role === "super_admin";
  const keys = useApi<any>("/api/me/keys");
  const accts = useApi<any>("/api/wallet/accounts");
  const providers: any[] = keys.data?.providers ?? [];
  const rows: any[] = keys.data?.keys ?? [];
  // One entry per provider+environment (keys are stored per credential name).
  const byPe = new Map<string, any>();
  for (const r of rows) { const k = `${r.provider_id}:${r.environment}`; const cur = byPe.get(k); if (!cur || (cur.status !== "connected" && r.status === "connected")) byPe.set(k, r); }
  const entries = [...byPe.values()].map((r) => ({ ...r, provider: providers.find((p) => p.id === r.provider_id) }));
  const accounts: any[] = (accts.data?.accounts ?? []).filter((a: any) => a.status === "active" && a.kind !== "paper");
  const working = entries.filter((e) => e.status === "connected").length;
  return (
    <section className="rounded-2xl border-2 border-up/35 bg-panel/80 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2"><UserRound className="size-5 text-up" /><h2 className="text-[1.25rem] font-semibold">{owner ? "My personal trading APIs" : "My API keys"}</h2>
            <span className="rounded-md bg-up px-2 py-0.5 text-[10px] font-bold text-[#04130d]">{owner ? "SUPER ADMIN · PERSONAL" : "PERSONAL"}</span></div>
          <p className="mt-1 max-w-3xl text-[13px] text-muted">{owner ? "Your own brokerage, exchange and swap keys, for trading your own money as yourself. They're never used for Merod or for any other user." : "Your own brokerage, exchange and swap keys. Merod encrypts them and uses them only for your account."}</p>
        </div>
        <span className="text-[12px] text-muted">{working} working · {entries.length} saved</span>
      </div>
      {/* Two clearly different zones: 🧪 PAPER (practice money) and 💵 REAL MONEY, plus data/AI keys that never move money. */}
      {(() => {
        const trading = (e: any) => TRADING_CATS.has(e.provider?.category);
        const zone = (kind: "paper" | "real") => {
          const ks = entries.filter((e) => trading(e) && moneyKind(e.provider?.category, e.environment) === kind);
          const acs = (accts.data?.accounts ?? []).filter((a: any) => a.status === "active" && a.kind !== "paper" && !a.watch_only && (kind === "paper" ? a.environment === "sandbox" : a.environment !== "sandbox"));
          const real = kind === "real";
          return (
            <div className={cx("rounded-xl border-2 p-3", real ? "border-warn/60 bg-warn-soft/25" : "border-[#6aa8ff]/50 bg-[rgba(106,168,255,.07)]")}>
              <div className="mb-2 flex items-center gap-2"><MoneyBadge kind={kind} /><span className={cx("text-[13px] font-semibold", real ? "text-warn" : "text-[#a9cbff]")}>{real ? "Real money: trades use your actual funds" : "Paper: practice money, nothing real"}</span></div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Keys</div>
              <ul className="mb-2 mt-1 space-y-1">
                {ks.map((e) => { const [l, cls] = ST[e.status] ?? [e.status, "bg-panel-2 text-muted"]; return (
                  <li key={`${e.provider_id}${e.environment}`} className="flex items-center justify-between gap-2 text-[12.5px]"><span className="truncate">{e.provider?.name ?? e.provider_id}</span><span className={cx("shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium", cls)}>{l}</span></li>
                ); })}
                {!ks.length && <li className="text-[11.5px] text-faint">{real ? "No real-money keys yet. Add live keys below and pick “💵 Real money (live)”." : "No paper/sandbox keys (optional — Merod's own paper account always works)."}</li>}
              </ul>
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Trading accounts</div>
              <ul className="mt-1 space-y-1">
                {kind === "paper" && <li className="flex items-center justify-between gap-2 text-[12.5px]"><span>Merod paper account</span><span className="rounded-md bg-up-soft px-1.5 py-0.5 text-[10.5px] text-up">Always on</span></li>}
                {acs.map((a: any) => <li key={a.id} className="flex items-center justify-between gap-2 text-[12.5px]"><span className="truncate">{a.label}</span><span className="shrink-0 text-[10.5px] text-faint">{a.kind === "wallet" ? "wallet" : a.provider_id}</span></li>)}
                {real && !acs.length && <li className="text-[11.5px] text-faint">None connected — real trades have nowhere to go yet. <Link href="/wallet" className="underline">Connect in Wallet & Funding</Link></li>}
              </ul>
            </div>
          );
        };
        const data = entries.filter((e) => !trading(e));
        return (
          <>
            <div className="mt-4 grid gap-3 md:grid-cols-2">{zone("paper")}{zone("real")}</div>
            <div className="mt-3 rounded-xl border border-line bg-bg-2/50 p-3">
              <div className="mb-2 flex items-center gap-2"><MoneyBadge kind="data" /><span className="text-[13px] font-semibold">Data & AI keys (can&apos;t move money)</span></div>
              <ul className="grid gap-1 sm:grid-cols-2">
                {data.map((e) => { const [l, cls] = ST[e.status] ?? [e.status, "bg-panel-2 text-muted"]; return <li key={`${e.provider_id}${e.environment}`} className="flex items-center justify-between gap-2 text-[12.5px]"><span className="truncate">{e.provider?.name ?? e.provider_id}</span><span className={cx("shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium", cls)}>{l}</span></li>; })}
                {!data.length && <li className="text-[11.5px] text-faint">None yet.</li>}
              </ul>
            </div>
          </>
        );
      })()}
      <a href="#my-keys" className="mt-3 inline-flex items-center gap-1 text-[12px] text-up hover:underline"><ArrowDown className="size-3.5" /> Add or edit my keys below</a>
    </section>
  );
}
