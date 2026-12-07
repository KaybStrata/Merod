/**
 * Public description of everything Merod does, in plain words. Used by the public /features page and /llms.txt so
 * people and AI tools (e.g. someone asking Claude to make an explainer video from the link) can see the whole product
 * without signing in. Keep it truthful: paper trading is the default; real money needs a connected account, the Real
 * money switch and 2FA.
 */
export const TAGLINE = "Trade stocks, crypto, meme coins and options by just saying what you want.";
export const SUMMARY =
  "Merod is an AI trading app. You type (or talk) what you want in plain English, and Merod turns it into risk-checked trades, bots and strategies for stocks, crypto, meme coins and options. Everything starts in paper trading with practice money, and every decision, trade and profit is shown live and explained in plain words.";

export type FeatureGroup = { id: string; title: string; intro: string; items: { name: string; text: string; example?: string }[] };

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: "ask", title: "Just say it", intro: "The prompt box understands everyday English, typos included.",
    items: [
      { name: "Prompt to trade", text: "Type a trade and Merod drafts the exact order (size, price, stop-loss, take-profit), runs every safety check, and shows it before anything happens.", example: "“Buy $500 of SOL and sell it if it's up 5%”" },
      { name: "Several things at once", text: "One message can hold many instructions; Merod splits them and does each one.", example: "“Sell half my ETH, buy $200 of NVDA, and alert me if BTC drops 5%”" },
      { name: "Change everything in one line", text: "Edit every bot at once: budgets, stop-losses, take-profits, trade sizes.", example: "“Increase all budgets by 7%” · “stop loss 5% on all bots”" },
      { name: "Ask anything", text: "Live prices, history, market hours, news, your portfolio, what each bot is doing, and how much you made in any time window.", example: "“How much did I make in the past 2 minutes, sold only?” · “When does the stock market open?”" },
      { name: "Talk mode", text: "Chat with Merod in tabs like a messaging app. It can speak back, and every bot, trade and switch can announce what it's doing in the conversation as it happens." },
      { name: "Learn from links", text: "Paste YouTube videos, articles or websites (as many as you like). Merod reads them, tells you what it learned, and trains a bot on that strategy, even after the bot is running." },
    ],
  },
  {
    id: "ai", title: "Every AI, together", intro: "Pick one brain or combine them.",
    items: [
      { name: "Tomo", text: "Merod's own built-in rules: fast, free, no key needed. It handles trades, bots, settings and market data on its own." },
      { name: "Claude and ChatGPT", text: "Connect your own Claude or OpenAI key for open-ended questions, research and planning." },
      { name: "All AIs", text: "One switch runs Tomo, Claude and ChatGPT together: you see both AI answers side by side, the plan they agree on is used, and Auton thinks with all of them." },
      { name: "Auton", text: "An autonomous trader. Give it a goal and a budget (or just say “start”) and it studies your trades, the market and your skills, then creates, runs and retires its own bots within its limits. Everything it thinks and does is shown in Activity." },
    ],
  },
  {
    id: "bots", title: "Bots that trade for you", intro: "Describe a strategy in a sentence; Merod builds the bot.",
    items: [
      { name: "Bots from a sentence", text: "Dip buyers, take-profit loops, recurring buys, price triggers, SMA crossovers, watchlist and new-launch scanners, rebalancers and more.", example: "“Top 10 Solana meme coins, buy now, sell at +2%, repeat”" },
      { name: "Plan check in plain English", text: "Before you turn a bot on, Merod explains in one sentence what it will do and test-runs it on past prices, including why “100% winners” can still lose money." },
      { name: "Fast", text: "Price-watching bots check their coins twice a second; prices for coins you trade refresh every second, and bots wake up the moment their coin moves." },
      { name: "Smarter trades", text: "Best price across venues, one smart retry on rejected orders, trailing stops, sizing that shrinks on wild or thin coins, filters for coins that already pumped or look like scams, memory of coins that keep losing for you, and awareness of crashing markets and bad news." },
      { name: "A/B test bots", text: "“Make 3 variants of Dip buyer” runs versions side by side at half size; after a day the winner keeps going and the rest pause." },
      { name: "Full control", text: "Edit, pause, resume or delete any bot, or turn all bot trading off with one switch." },
    ],
  },
  {
    id: "auto", title: "Auto switches", intro: "Four helpers you can switch on for every bot, or just one.",
    items: [
      { name: "Auto trainer", text: "Learns from losses and rejected orders and tunes a bot's settings." },
      { name: "Auto gainer", text: "Grows a bot's $ per trade from its winnings, and shrinks it back after losses." },
      { name: "Auto adjuster", text: "Fits stop-loss, take-profit and dip size to how much each coin is moving." },
      { name: "Auto scanner", text: "Finds the strongest movers and points idle bots at them." },
      { name: "Learning", text: "Reviews your recent trades (from every second to daily) and suggests or auto-applies safe fixes, like pausing a losing bot or avoiding a losing coin." },
    ],
  },
  {
    id: "markets", title: "Everything you can trade", intro: "One place for every market.",
    items: [
      { name: "Crypto and meme coins", text: "Coins on Solana, Ethereum, Base and more, with live prices from DEX Screener, Jupiter, Birdeye and CoinGecko, available 24/7." },
      { name: "Stocks and ETFs", text: "US stocks with prices from Alpaca, by prompt, bot or Auton." },
      { name: "Options", text: "Calls and puts on stocks and coins, by prompt or bot, priced with Black-Scholes from the live price. Paper trading only for now." },
      { name: "Mimic", text: "Follow and copy top traders and public wallets, filtered by who's most profitable over any time window." },
    ],
  },
  {
    id: "truth", title: "Profits you can trust", intro: "Merod separates real profit from paper gains everywhere.",
    items: [
      { name: "Profit made vs. holdings", text: "Every P&L shows “profit made” (sold trades only, locked in) separately from what coins you still hold are up or down." },
      { name: "Profit map", text: "A grid of profit for every source (bots, Auton, prompts, Mimic, Tomo…) and every time frame from 1 minute to all time, with winners and losers shown separately." },
      { name: "Any time window", text: "Graphs and totals for 1 minute up to years, with a custom dial and a comparison with the period before." },
      { name: "Live activity", text: "A live feed of every thought, decision and trade from bots, Auton, Tomo and Mimic. Hover any line for a plain-English explanation; open it wider to see more." },
      { name: "Honest numbers", text: "Money you add or take out isn't counted as profit, fees are shown and taken out, and stuck or stale prices are flagged instead of hidden." },
    ],
  },
  {
    id: "safety", title: "Safe by default", intro: "Practice first; real money only when you say so.",
    items: [
      { name: "Paper trading", text: "Every account starts with practice money, and you can add any amount by just asking (“add $1,000,000 paper money”)." },
      { name: "Real money, on purpose", text: "Real trades need your own connected broker or exchange, the Real money switch and 2FA. Paper and real keys are clearly labelled 🧪 PAPER and 💵 REAL MONEY." },
      { name: "Your rules", text: "Skills (lasting rules for how every AI and bot decides), Rules (aimed at one bot, all bots or prompts), Points (short-term instructions) and Schedules." },
      { name: "Guardrails", text: "Approvals, an emergency stop, encrypted keys the AI never sees, and an audit log of every action." },
    ],
  },
  {
    id: "organize", title: "Organized your way", intro: "Tools to plan and see your whole setup.",
    items: [
      { name: "Map", text: "A canvas with unlimited tabs that connects bots, prompts, skills and points so you can see and run your setup visually." },
      { name: "E-wallets", text: "Named money pots that automatically collect a share of your profits." },
      { name: "Summaries", text: "Ask for a summary or status of everything happening across Merod at any time." },
    ],
  },
];

export const HOW_IT_WORKS = [
  ["Ask", "Type or say what you want: a trade, a bot, a rule or a question."],
  ["Review", "Merod shows the plan in plain English with every safety check, and test-runs bots on past prices."],
  ["Approve", "Approve once, or let it run within the limits you set."],
  ["Watch", "Follow every decision and profit live, pause anything, or hit the emergency stop."],
] as const;

/** The whole description as plain text (for /llms.txt and anyone who wants to copy it). */
export function featuresText(origin: string) {
  const lines = [
    `# Merod`, ``, `> ${TAGLINE}`, ``, SUMMARY, ``,
    `Website: ${origin}  ·  Full feature list: ${origin}/features  ·  Sign up: ${origin}/signup`, ``,
    `## How it works`, ...HOW_IT_WORKS.map(([a, b], i) => `${i + 1}. ${a}: ${b}`), ``,
  ];
  for (const g of FEATURE_GROUPS) {
    lines.push(`## ${g.title}`, g.intro, "");
    for (const it of g.items) lines.push(`- **${it.name}**: ${it.text}${it.example ? ` Example: ${it.example}` : ""}`);
    lines.push("");
  }
  lines.push(`## Notes`, `- Paper trading (practice money) is the default. Real-money trading requires a connected broker/exchange account, the Real money switch and 2FA.`, `- Merod is a tool, not financial advice. Past results don't guarantee future ones.`);
  return lines.join("\n");
}
