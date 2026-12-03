/**
 * Market-hours questions answered directly (no asset lookup): US stock market (NYSE / Nasdaq) regular session
 * 9:30am–4:00pm Eastern, Monday–Friday; pre-market 4:00–9:30am and after-hours 4:00–8:00pm. Crypto trades 24/7.
 * Exchange holidays and early closes are not modelled, so the answer says so.
 */
const ASK = /\b(when|what time|is|are|does|do|will|hours?|open(?:s|ing)?|close(?:s|d)?)\b[^?]*\b(stock ?markets?|markets?|nyse|nasdaq|wall street|exchanges?|stocks?)\b|\b(stock ?markets?|nyse|nasdaq|wall street)\b[^?]*\b(open|close|hours)\b/i;

export function marketHoursAnswer(text: string, now = new Date()): string | null {
  const t = text.toLowerCase();
  if (!ASK.test(t) || !/\b(open|opens|opening|close|closes|closed|closing|hours|start|end|trading hours)\b/.test(t)) return null;
  if (/\b(buy|sell|bot|alert|make|create)\b/.test(t)) return null; // a trade/bot that mentions the open is not a question about hours
  const ny = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const day = ny.getDay(), mins = ny.getHours() * 60 + ny.getMinutes();
  const OPEN = 9 * 60 + 30, CLOSE = 16 * 60;
  const dur = (m: number) => { const h = Math.floor(m / 60), r = m % 60; return h ? `${h}h ${r}m` : `${r}m`; };
  const weekday = day >= 1 && day <= 5;
  const nyNow = ny.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  let status: string;
  if (weekday && mins >= OPEN && mins < CLOSE) status = `It's **open now** (${nyNow} in New York) and closes in **${dur(CLOSE - mins)}**, at 4:00pm Eastern.`;
  else if (weekday && mins < OPEN) status = `It's **closed right now** (${nyNow} in New York). It opens **today at 9:30am Eastern**, in **${dur(OPEN - mins)}**${mins >= 4 * 60 ? " (pre-market trading is running now)" : ""}.`;
  else {
    // After the close or on a weekend: next weekday 9:30am.
    let add = 1; let d = (day + 1) % 7;
    while (d === 0 || d === 6) { add++; d = (d + 1) % 7; }
    const toOpen = (add * 24 * 60) - mins + OPEN;
    const name = add === 1 ? "tomorrow" : ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][d];
    status = `It's **closed right now** (${nyNow} in New York). It opens **${name} at 9:30am Eastern**, in about **${dur(toOpen)}**${weekday && mins < 20 * 60 ? " (after-hours trading runs until 8:00pm)" : ""}.`;
  }
  return [
    `🇺🇸 **US stock market (NYSE & Nasdaq)**`,
    status,
    `• Regular hours: 9:30am – 4:00pm Eastern, Monday to Friday.`,
    `• Pre-market: 4:00 – 9:30am · After-hours: 4:00 – 8:00pm (fewer trades, bigger price jumps).`,
    `• Closed on US market holidays (e.g. Thanksgiving, Christmas) and some days close early at 1:00pm. Merod doesn't track holidays yet, so double-check those days.`,
    `• Crypto never closes: coins trade 24/7. Paper stock trades in Merod work any time, but stock prices only really move while the market is open.`,
  ].join("\n");
}
