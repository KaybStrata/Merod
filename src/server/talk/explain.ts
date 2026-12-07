import "@/lib/server-only-shim";
import { one } from "../db";
import { explainActivity } from "@/lib/explainActivity";

/**
 * "Explain" on a Talk announcement: what happened, why, and what (if anything) to do — in plain words.
 * Known messages are explained instantly from rules (plus the real order's reason when it's a rejection);
 * anything else is explained by Tomo with Claude/ChatGPT when one is connected.
 */
const money = (s: string) => `$${Number(s.replace(/,/g, "")).toLocaleString("en-US", { maximumFractionDigits: 6 })}`;

const RULES: [RegExp, (m: RegExpMatchArray) => string[]][] = [
  [/Order rejected: Holding ([\d.,]+), selling ([\d.,]+)/i, (m) => [
    `The bot tried to sell ${m[2]} coins, but the account holds ${m[1]} of them, so nothing was sold.`,
    "Usually another bot, Mimic or an earlier sale already sold them (several bots can trade the same coin in one account), or a fake double-sale was undone. Merod now refuses to sell coins that aren't there, so no fake profit is booked.",
    "Nothing to do: the bot will buy again on its next signal.",
  ]],
  [/Take-profit: bought at \$([\d.,e-]+), now \$([\d.,e-]+) \(up ([\d.]+)%, target up ([\d.]+)%\)/i, (m) => [
    `The coin was bought at ${money(m[1])} and is now ${money(m[2])} (up ${m[3]}%). That beat the bot's take-profit target of +${m[4]}%, so it sold to lock in the gain.`,
    "This is the loop working as set up: buy, wait for the target, sell, then look for the next entry.",
  ]],
  [/Validated instruction sent to Universal Trading Engine/i, () => [
    "The bot's order passed all of Merod's checks (price, cash, your rules and skills) and was sent to the trading engine to be filled.",
    "The next announcement shows whether it filled or was rejected.",
  ]],
  [/switched to (\S+) \(([+\-][\d.,]+)% in 24h, top mover\)/i, (m) => [
    `The auto scanner moved this loop to ${m[1]}, because it's the coin up the most in the last 24 hours (${m[2]}%).`,
    Number(m[2].replace(/[+,]/g, "")) > 1000 ? `A move of ${m[2]}% in a day almost always means a brand-new or very thin coin: prices can collapse just as fast. Turn the scanner off on this bot if you'd rather it keep its coin.` : "Top movers can keep running, or reverse sharply.",
  ]],
  [/Cycle failed/i, () => [
    "Auton tried to run its regular check-in but couldn't finish it this time: usually the database was briefly unreachable or an AI provider didn't answer.",
    "It retries on its own in a few seconds; nothing was bought or sold by the failed cycle.",
  ]],
  [/(?:Sell|Buy) (\S+) \$([\d.,]+): rejected/i, (m) => [`An order to trade ${money(m[2])} of ${m[1]} was rejected, so nothing was bought or sold.`]],
  [/^Tomo: Sell|Tomo: Buy/i, () => ["This is a tip or action from Tomo (the AI that trains on your links, gives tips and runs the autopilot)."]],
];

export async function explainNarration(userId: string, text: string) {
  const t = String(text ?? "").slice(0, 600);
  const lines: string[] = [];
  for (const [re, fn] of RULES) { const m = t.match(re); if (m) { lines.push(...fn(m)); break; } }
  // A rejection: show the real reason the engine gave for that coin's latest order.
  const rej = t.match(/(?:Sell|Buy|SELL|BUY)\s+(\$?[A-Za-z0-9]{2,12})\b[^\n]*rejected|rejected[^\n]*?\b([A-Z]{2,10})\b/);
  const sym = (rej?.[1] ?? rej?.[2] ?? "").replace(/^\$/, "");
  if (/rejected/i.test(t) && sym) {
    const o = await one<any>(`SELECT o.status_reason, o.updated_at FROM orders o JOIN assets a ON a.id=o.asset_id WHERE o.user_id=$1 AND upper(a.symbol)=upper($2) AND o.status='rejected' ORDER BY o.updated_at DESC LIMIT 1`, [userId, sym]).catch(() => null);
    if (o?.status_reason) lines.push(`Why (from the order engine): ${String(o.status_reason).slice(0, 220)}`);
  }
  const who = /^Auton/i.test(t) ? "auton" : /mimic|copy/i.test(t) ? "copy" : /^Tomo/i.test(t) ? "modo" : /bot/i.test(t) ? "bot" : "merod";
  const base = explainActivity({ source: who, kind: /rejected|failed|⚠/i.test(t) ? "warning" : /sold|bought|sell |buy /i.test(t) ? "execution" : "state", actor: "", title: t });
  if (!lines.length) lines.push(...base.lines);
  // Anything unclear: ask Tomo's AI for a plain-language explanation (only when Claude/ChatGPT is connected).
  if (lines.length < 2) {
    try {
      const { aiAvailable, llmStatus, AI_MODELS } = await import("../ai/llm");
      const provider = (await aiAvailable("openai", userId)) ? "openai" : (await aiAvailable("anthropic", userId)) ? "anthropic" : null;
      if (provider) {
        const list = AI_MODELS[provider as "openai" | "anthropic"] as readonly { id: string }[];
        const model = (list.find((m) => /mini|haiku/.test(m.id)) ?? list[0]).id; // a fast model is plenty here
        const ai = await llmStatus(provider as any, model, `Explain this Merod trading app announcement to a beginner in 2-3 short sentences: what happened, why, and whether they need to do anything. Announcement: "${t}"`, lines.join("\n"), userId);
        if (ai?.trim()) lines.push(ai.trim());
      }
    } catch { /* rules only */ }
  }
  return { headline: lines.length ? base.headline : "An update from Merod.", lines: lines.length ? lines : ["This is a status update: nothing needs your attention."] };
}
