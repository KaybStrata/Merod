"use client";
import Link from "next/link";
import { KeyRound, Cpu, Banknote, Building2, Bitcoin, Link2, Globe2, ShieldCheck, Wallet, ArrowRight } from "lucide-react";
import { SectionTabs } from "@/components/SectionTabs";
import { UserApiKeys } from "@/components/UserApiKeys";
import { RealMoneyStatus } from "@/components/RealMoneyStatus";
import { RealApiList } from "@/components/RealApiList";
import { MoneyBadge } from "@/components/MoneyBadge";
import { usePageTitle } from "@/components/shell/context";
import { Card } from "@/components/ui";

const KEY_TABS = [
  { href: "/broker-keys", label: "Broker keys", icon: KeyRound },
  { href: "/ai-keys", label: "AI keys", icon: Cpu },
  { href: "/real-money-keys", label: "Real money APIs", icon: Banknote },
];

const SECTIONS = [
  { id: "stocks", title: "Real stock brokers (e.g. Alpaca live)", icon: Building2, note: "Your own brokerage account. Real stock trades and their profit happen there (e.g. they show on alpaca.markets)." },
  { id: "exchanges", title: "Real crypto exchanges", icon: Bitcoin, note: "Your own exchange account. Real crypto profit stays there. Give keys trade permission only, never withdrawals." },
  { id: "onchain", title: "On-chain swaps (real wallets)", icon: Link2, note: "Real swaps from your own wallet; these keys raise quotas or unlock routes. Trades are signed by your wallet." },
  { id: "global", title: "Global & connected brokers", icon: Globe2, note: "Regional brokers. Local eligibility rules apply." },
] as const;

/** Everything for real money in one place: is it set up, and your live keys (pick “💵 Real money (live)” on each). */
export default function RealMoneyKeysPage() {
  usePageTitle({ section: "Account · Keys", title: "Real money APIs", accent: "Real" });
  return (
    <div className="space-y-4">
      <SectionTabs tabs={KEY_TABS} />
      <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-warn/50 bg-warn-soft/20 px-4 py-3 text-[13px]">
        <MoneyBadge kind="real" />
        <span>Keys here trade <b>your actual money</b>. On each provider, switch to <b>💵 Real money (live)</b> before pasting live keys. Practice keys belong under <Link href="/broker-keys" className="underline">Broker keys</Link> with <b>🧪 Paper / sandbox</b>.</span>
      </div>
      <RealMoneyStatus />
      <RealApiList />
      <div id="keys" className="grid scroll-mt-24 grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {SECTIONS.map((s) => (
            <UserApiKeys key={s.id} sections={[s.id]} title={s.title}
              intro={<p className="mb-3 flex items-center gap-2 text-xs text-muted"><s.icon className="size-3.5 text-warn" />{s.note}</p>} />
          ))}
        </div>
        <div className="space-y-4">
          <Card title="Going live, step by step" icon={<ShieldCheck className="size-4 text-up" />}>
            <ol className="list-decimal space-y-1.5 pl-4 text-sm text-muted">
              <li>Turn on 2FA (Settings → Security, Google Authenticator).</li>
              <li>Paste your live keys here with <b className="text-text">💵 Real money (live)</b> selected, then <b className="text-text">Test my keys</b>.</li>
              <li>Connect the account in <b className="text-text">Wallet & Funding</b>.</li>
              <li>Turn on the <b className="text-text">Real money switch</b> (needs 2FA).</li>
              <li>Use <b className="text-text">Jump in</b> to move paper bots and AI to real money.</li>
            </ol>
            <Link href="/wallet" className="mt-3 inline-flex items-center gap-1 text-sm text-accent-2 hover:underline"><Wallet className="size-4" /> Wallet & Funding <ArrowRight className="size-3.5" /></Link>
          </Card>
          <Card title="Safety">
            <ul className="space-y-1.5 text-xs text-muted">
              <li>• Keys are encrypted and never shown again after saving.</li>
              <li>• Never give a key withdrawal permission. Trading is enough.</li>
              <li>• Real orders need the Real money switch and your 2FA code.</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
