import "@/lib/server-only-shim";
import { scopePnl, type Scope } from "../pnl-scope";

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sgn = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n)).replace("−", "")}`;

/** Plain-words P&L: real (sold) profit vs. paper gains on what's still held, money put in, return, previous period. */
export async function explainPnl(userId: string, text: string): Promise<string | null> {
  const t = text.toLowerCase();
  if (!/\b(explain|what does|what is|what's|is (this|that|it) (real )?profit|how much (did|have) (i|my|we)|how much .*(invest|put in|made|make|profit|lose|lost)|break ?down)\b/.test(t)) return null;
  if (!/\b(p&l|pnl|p and l|profit|loss|invest|invested|made|make|gain|return|earn)/.test(t)) return null;
  if (!/\b(my|i|me|this|that|it|we)\b/.test(t)) return null;
  const scope: Scope = /\bbots?\b|\bai bots?\b|\bagents?\b/.test(t) ? "bot" : /\bauton\b/.test(t) ? "auton" : /\bmimic|copy\b/.test(t) ? "copy" : /\bmodo\b/.test(t) ? "modo" : /\bauto\b/.test(t) ? "auto" : "trades";
  const m = t.match(/(\d+)\s*(min|minute|m|hour|h|day|d|week|w)s?\b/);
  const unit = m?.[2] ?? "";
  const range = m ? Number(m[1]) * (unit.startsWith("m") ? 60 : unit.startsWith("h") ? 3600 : unit.startsWith("d") ? 86_400 : 604_800) : /\ball[- ]time|ever|total\b/.test(t) ? null : 86_400;
  const label = range == null ? "all time" : range === 86_400 ? "in the last 24 hours" : `in the last ${m![1]} ${unit.startsWith("m") ? "minutes" : unit.startsWith("h") ? "hours" : unit.startsWith("d") ? "days" : "weeks"}`;
  const d: any = await scopePnl(userId, scope, range);
  const p = d.period, losses = Math.max(0, p.closed - p.wins);
  const who = { trades: "all your trading", bot: "your bots", auton: "Auton", copy: "Mimic", modo: "Modo", auto: "auto trading", prompt: "your prompts", manual: "your own orders" }[scope];
  const lines = [
    `Here's ${who} ${label}, in plain words:`,
    `• Total shown: ${sgn(p.pnl)}. That's two things added together:`,
    `   – Real profit: ${sgn(p.realized)} from ${p.closed} trade${p.closed === 1 ? "" : "s"} that were sold (${p.wins} won, ${losses} lost). This is locked in.`,
    `   – On coins still held: ${sgn(d.unrealized)} — ${d.open?.length ?? 0} open position${d.open?.length === 1 ? "" : "s"}${d.openCost ? ` bought for ${usd(d.openCost)}, worth ${usd(d.openValue)} now` : ""}. Not profit until sold; it can shrink. It includes coins bought before this period.`,
    `• Money put in: ${usd(p.bought)} spent on buys ${label}${d.openCost ? `, with ${usd(d.openCost)} still tied up in open positions` : ""}. All time ${usd(d.invested)} traded (the same dollars get reused after each sale, so that's more than the money actually in).`,
    p.bought > 0 ? `• Return on what was spent: ${(p.realized / p.bought * 100).toFixed(2)}% real profit.` : null,
    d.previous ? `• The period before made ${sgn(d.previous.pnl)} in real profit from ${d.previous.closed} sold trade${d.previous.closed === 1 ? "" : "s"}.` : null,
    `• ${d.paper ? "This is paper money (practice): nothing real was made or lost." : "This includes real-money trades."}`,
    `Ask “explain my bots' P&L for 6 hours”, “… for 7 days” or “… all time” for another view.`,
  ];
  return lines.filter(Boolean).join("\n");
}
