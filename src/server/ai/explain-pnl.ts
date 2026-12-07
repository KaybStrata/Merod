import "@/lib/server-only-shim";
import { scopePnl, type Scope } from "../pnl-scope";

const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sgn = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n)).replace("−", "")}`;

/** Plain-words P&L: real (sold) profit vs. paper gains on what's still held, money put in, return, previous period. */
/**
 * The time window in a question: "past 2 minutes", "last hour", "this past 30 seconds", "today", "this week",
 * "last 3 days", "all time". Returns seconds (null = all time) and a label; default 24 hours.
 */
export function parseWindow(t: string): { range: number | null; label: string } {
  const UNIT: [RegExp, number, string][] = [[/^s(ec(ond)?s?)?$/, 1, "second"], [/^m(in(ute)?s?)?$/, 60, "minute"], [/^h(ou)?r?s?$/, 3600, "hour"], [/^d(ays?)?$/, 86_400, "day"], [/^w(ee)?ks?$/, 604_800, "week"], [/^mo(nth)?s?$/, 2_592_000, "month"], [/^y(ea)?rs?$/, 31_536_000, "year"]];
  const unitOf = (u: string) => UNIT.find(([re]) => re.test(u));
  const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, thirty: 30 };
  const m = t.match(/\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|ten|fifteen|thirty)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mo|years?|yrs?)\b/);
  if (m) {
    const u = unitOf(m[2]); const n = words[m[1]] ?? Number(m[1]);
    if (u && n > 0) return { range: Math.max(1, Math.round(n * u[1])), label: `in the last ${n === 1 ? "" : `${n} `}${u[2]}${n === 1 ? "" : "s"}` };
  }
  const bare = t.match(/\b(?:last|past|this|the past|this past)\s+(second|minute|hour|day|week|month|year)\b/);
  if (bare) { const u = unitOf(bare[1])!; return { range: u[1], label: `in the last ${u[2]}` }; }
  if (/\btoday\b/.test(t)) { const now = new Date(); const sec = Math.max(60, Math.round((now.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 1000)); return { range: sec, label: "today" }; }
  if (/\byesterday\b/.test(t)) return { range: 2 * 86_400, label: "in the last 2 days" };
  if (/\ball[- ]time|\bever\b|\btotal\b|\bsince (i )?start/.test(t)) return { range: null, label: "all time" };
  return { range: 86_400, label: "in the last 24 hours" };
}

export async function explainPnl(userId: string, text: string): Promise<string | null> {
  const t = text.toLowerCase();
  if (!/\b(explain|what does|what is|what's|is (this|that|it) (real )?profit|how much (did|have|do) (i|my|we)|how much .*(invest|put in|made|make|profit|lose|lost)|what (did|have) (i|we) (make|made|earn|lose|lost)|did i (make|lose|profit)|my (profit|p&l|pnl|earnings)|break ?down)\b/.test(t)) return null;
  if (!/\b(p&l|pnl|p and l|profit|loss|invest|invested|made|make|gain|return|earn)/.test(t)) return null;
  if (!/\b(my|i|me|this|that|it|we)\b/.test(t)) return null;
  const scope: Scope = /\bbots?\b|\bai bots?\b|\bagents?\b/.test(t) ? "bot" : /\bauton\b/.test(t) ? "auton" : /\bmimic|copy\b/.test(t) ? "copy" : /\bmodo\b/.test(t) ? "modo" : /\bauto\b/.test(t) ? "auto" : /\boptions?\b|\bcalls?\b|\bputs?\b/.test(t) ? "options" : "trades";
  const { range, label } = parseWindow(t);
  const d: any = await scopePnl(userId, scope, range);
  const p = d.period, losses = Math.max(0, p.closed - p.wins);
  const who = ({ trades: "all your trading", bot: "your bots", auton: "Auton", copy: "Mimic", modo: "Tomo", auto: "auto trading", prompt: "your prompts", manual: "your own orders" } as Record<string, string>)[scope] ?? "your trading";
  // "profit only", "sold only", "realized", "no coin value": just what sold trades made, short.
  if (/\b(sold|realized|realised|locked|closed)\b|\bprofit ?(only|\/)|\bonly profit\b|\bno (coin|stock|holding)|without (coin|stock|holding)|\bnot (value|holdings)\b/.test(t)) {
    if (!p.closed) return `${label[0].toUpperCase()}${label.slice(1)}, ${who === "all your trading" ? "you" : who} sold nothing, so profit made is $0.00 (sold trades only — coins and stocks you still hold aren't counted).`;
    const g = Number(p.gains ?? 0), l = Number(p.losses ?? 0);
    return [
      `Profit made ${label} (sold trades only): **${sgn(p.realized)}**`,
      `• ${p.closed} trade${p.closed === 1 ? "" : "s"} sold: ${p.wins} at a profit (+${usd(g)}), ${losses} at a loss (−${usd(Math.abs(l))}).`,
      p.fees ? `• Fees: −${usd(p.fees)}, already taken out of that number.` : null,
      `• Coins and stocks you still hold aren't counted — this is only money locked in by selling.`,
      d.previous ? `• The ${label.replace("in the last ", "")} before that: ${sgn(d.previous.pnl)} from ${d.previous.closed} sold trade${d.previous.closed === 1 ? "" : "s"}.` : null,
      d.paper ? `• Paper money (practice).` : null,
    ].filter(Boolean).join("\n");
  }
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
