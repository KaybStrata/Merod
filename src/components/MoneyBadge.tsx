import { cx } from "@/components/ui";

/** Which kind of money a key / account touches. */
export type MoneyKind = "paper" | "real" | "data";
export const TRADING_CATS = new Set(["stock_execution", "crypto_execution", "crypto_exchange"]);

/** A trading key in the sandbox environment is paper; in production it's real money. Data / AI keys never touch money. */
export function moneyKind(category: string | undefined, environment: string | undefined): MoneyKind {
  if (!category || !TRADING_CATS.has(category)) return "data";
  return environment === "sandbox" || environment === "paper" ? "paper" : "real";
}

const STYLE: Record<MoneyKind, { label: string; cls: string; tip: string }> = {
  paper: { label: "🧪 PAPER", cls: "border-[#6aa8ff]/50 bg-[rgba(106,168,255,.14)] text-[#8fbcff]", tip: "Paper / sandbox: fake money for practice. Nothing real is bought or sold." },
  real: { label: "💵 REAL MONEY", cls: "border-warn/60 bg-warn-soft text-warn", tip: "Real money: orders through this key buy and sell with your actual funds." },
  data: { label: "DATA · NO MONEY", cls: "border-line bg-panel-2 text-muted", tip: "Prices, news, wallets or AI. This key can't move any money." },
};

export function MoneyBadge({ kind, className, short }: { kind: MoneyKind; className?: string; short?: boolean }) {
  const s = STYLE[kind];
  return <span title={s.tip} className={cx("inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wide", s.cls, className)}>{short && kind === "data" ? "DATA" : s.label}</span>;
}

/** Banner that sits right above the key boxes so it's obvious which kind of key you're pasting. */
export function MoneyBanner({ kind, provider }: { kind: MoneyKind; provider: string }) {
  if (kind === "data") return <p className="rounded-lg border border-line bg-panel-2/60 px-3 py-2 text-[11.5px] text-muted"><MoneyBadge kind="data" className="mr-1.5" />{provider} keys give Merod data or AI access. They can&apos;t trade or move money.</p>;
  return kind === "paper"
    ? <p className="rounded-lg border border-[#6aa8ff]/40 bg-[rgba(106,168,255,.08)] px-3 py-2 text-[11.5px] text-[#a9cbff]"><MoneyBadge kind="paper" className="mr-1.5" />You&apos;re adding <b>paper / sandbox</b> keys for {provider}: practice money only. Use the provider&apos;s <b>paper or sandbox</b> key here, not your live one.</p>
    : <p className="rounded-lg border border-warn/50 bg-warn-soft px-3 py-2 text-[11.5px] text-warn"><MoneyBadge kind="real" className="mr-1.5" />You&apos;re adding <b>REAL MONEY</b> keys for {provider}: trades use your actual funds. Give the key trade permission only, never withdrawals. Real orders also need the Real money switch and 2FA.</p>;
}

/** Legend explaining the three labels. */
export function MoneyLegend({ className }: { className?: string }) {
  return (
    <div className={cx("flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-line bg-panel/60 px-3 py-2 text-[11.5px] text-muted", className)}>
      <span className="font-semibold text-text">How to tell keys apart:</span>
      <span className="flex items-center gap-1.5"><MoneyBadge kind="paper" /> practice money (sandbox keys)</span>
      <span className="flex items-center gap-1.5"><MoneyBadge kind="real" /> your actual funds (live keys)</span>
      <span className="flex items-center gap-1.5"><MoneyBadge kind="data" /> prices / news / AI only</span>
    </div>
  );
}
