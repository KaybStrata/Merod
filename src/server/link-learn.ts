import "@/lib/server-only-shim";
import { one, q } from "./db";
import { addLink, processMaterial } from "./learning/materials";
import { parseEdits, parseTargets, applyEdits, fmtEdit, type Edit } from "./ai/bulk-edit";

/**
 * Learn from any link typed, pasted or dropped into a prompt box — YouTube videos (title, channel and captions when
 * YouTube serves them), news articles, blog posts, strategy pages.
 *
 * Every link is read once (safely: public sites only, size/time capped) and turned into lessons that every AI then
 * uses (Modo, ChatGPT, Claude, Auton, Tomo). What else happens depends on the words around the link:
 *   learn / study (default)              → lessons saved and used from now on
 *   train / adjust / tune  + bots/<name> → the numbers in the lessons (stop-loss, take-profit, dip, $ per trade) are applied to them
 *   + skills / "as a skill"              → a skill is made from the lessons
 *   + auton                              → Auton gets the lessons as goals and focuses on the coins/stocks named
 *   + momo                               → Tomo (the Advisor) studies it and gives tips from it
 *   copy / replicate / make a bot        → a bot that trades the strategy is prepared (follows the normal approval rules)
 *   execute / trade it / buy / sell      → the trade is prepared on the named coin/stock (follows the normal approval rules)
 */
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+|\b(?:www\.)?(?:youtube\.com|youtu\.be|x\.com|twitter\.com|reddit\.com|medium\.com|substack\.com|coindesk\.com|cointelegraph\.com|bloomberg\.com|reuters\.com|cnbc\.com|investopedia\.com|tradingview\.com|finance\.yahoo\.com)\/[^\s<>"'`]+/gi;
export function extractLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(URL_RE)) {
    let u = m[0].replace(/[),.;!?\]]+$/, "");
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    try { new URL(u); out.add(u); } catch { /* not a link */ }
  }
  return [...out].slice(0, 100); // as many as you paste (100 per message keeps one reply readable)
}
export const hasLink = (text: string) => extractLinks(text).length > 0;

type Material = { id: string; kind: string; title: string; source_url: string; status: string; status_detail: string | null; summary: string | null; lessons: any[]; symbols: string[]; learned_by: string | null; tags: string[] };

/** Read (or reuse) one link and wait for its lessons. */
async function learnLink(userId: string, url: string): Promise<Material> {
  let id: string;
  try { id = await addLink(userId, url); }
  catch (e: any) {
    const prev = await one<{ id: string }>("SELECT id FROM training_materials WHERE user_id=$1 AND source_url=$2", [userId, url]);
    if (!prev) throw e;
    id = prev.id;
    await q("UPDATE training_materials SET active=true, status=CASE WHEN status='error' THEN 'queued' ELSE status END, attempts=CASE WHEN status='error' THEN 0 ELSE attempts END WHERE id=$1", [id]);
    // A video saved earlier with only its title: fetch its description / captions again and re-learn.
    const { refreshYoutube } = await import("./learning/materials");
    await refreshYoutube(userId, id).catch(() => {});
  }
  await Promise.race([processMaterial(id).catch(() => {}), new Promise((r) => setTimeout(r, 45_000))]);
  return (await one<Material>("SELECT id, kind, title, source_url, status, status_detail, summary, lessons, symbols, learned_by, tags FROM training_materials WHERE id=$1", [id]))!;
}

/** Numbers the lessons state (stop-loss, take-profit, dip, amount), first mention wins. */
export function lessonEdits(texts: string[]): Edit {
  const out: Edit = {};
  for (const t of texts) {
    // Warnings ("Avoid: a 50% stop loss…") are never applied as settings.
    if (/^\s*avoid\b/i.test(t)) continue;
    const e: Edit = { ...(parseEdits(t) ?? {}) };
    // "a 4% dip", "4% pullback", "drops 5%", "dip of 3%"
    const dip = t.match(/(\d+(?:\.\d+)?)\s*%\s*(?:dip|drop|pull ?back|decline|correction)|(?:dips?|drops?|pull ?backs?|falls?)\s*(?:of|by)?\s*(\d+(?:\.\d+)?)\s*%/i);
    if (dip && e.dipPct === undefined) e.dipPct = Number(dip[1] ?? dip[2]);
    for (const k of ["stopLossPct", "takeProfitPct", "dipPct", "amountUsd"] as const) if (out[k] === undefined && e[k] !== undefined) out[k] = e[k];
  }
  return out;
}

/** Coins/stocks the material names that Merod can trade. */
/** Ordinary words that are also real tickers ("ALL", "YOU", "FOR"…) and Merod's own words: never read as coins/stocks. */
const NOT_TICKERS = new Set(("ALL YOU FOR EVER ZERO THE AND ARE BUT NOT CAN HAS HAD HIS HER ITS OUR OUT NEW NOW ONE TWO DAY WAY WHO WHY HOW "
  + "BEST GOOD BIG TOP LOW HIGH JUST LIKE MAKE MORE MOST ONLY OPEN REAL SAFE SEE SO GO ON AT BY IF IN IS IT OF OR TO UP US WE AN AS BE DO "
  + "ME MY NO OK HE AM PM TV ATH ROI USD EUR GBP PNL IPO CEO CFO ETF ETFS DCA RSI EMA SMA MACD VWAP ATR ADX TP SL RR APY APR NFT NFTS DEFI "
  + "AI AIS BOT BOTS AUTON MOMO TOMO MEROD MODO GPT YOLO FOMO HODL LIVE NEXT LAST WEEK YEAR TIME FREE EASY FAST GAIN LOSS RISK PLAN EDGE "
  + "WIN WINS LOSE CASH FUND FUNDS STOCK STOCKS COIN COINS CRYPTO TRADE TRADES TRADING STRATEGY NEED HELP TIPS FULL HALF").split(/\s+/));
const NAMES: Record<string, string> = { bitcoin: "BTC", ethereum: "ETH", ether: "ETH", solana: "SOL", dogecoin: "DOGE", cardano: "ADA", ripple: "XRP", xrp: "XRP", chainlink: "LINK", avalanche: "AVAX", polkadot: "DOT", litecoin: "LTC", tesla: "TSLA", nvidia: "NVDA", apple: "AAPL", microsoft: "MSFT", amazon: "AMZN" };
async function knownSymbols(symbols: string[], extra: string) {
  // Only real tickers: "$SOL", words already in capitals that aren't ordinary words, or spelled-out names (Bitcoin → BTC).
  const fromText = [
    ...[...extra.matchAll(/\$([A-Za-z]{2,6})\b/g)].map((m) => m[1].toUpperCase()),
    ...[...extra.matchAll(/(?<![A-Za-z$])([A-Z]{2,6})(?![a-z])/g)].map((m) => m[1]).filter((w) => !NOT_TICKERS.has(w)),
    ...[...extra.toLowerCase().matchAll(/\b([a-z]{3,10})\b/g)].map((m) => NAMES[m[1]]).filter(Boolean),
  ];
  const want = [...new Set([...fromText, ...(symbols ?? []).map((s) => s.toUpperCase()).filter((w) => !NOT_TICKERS.has(w))])].slice(0, 40);
  if (!want.length) return [] as string[];
  const rows = await q<{ symbol: string }>("SELECT DISTINCT ON (upper(symbol)) upper(symbol) AS symbol FROM assets WHERE upper(symbol) = ANY($1::text[]) AND last_price > 0", [want]).catch(() => []);
  const found = new Set(rows.map((r) => r.symbol));
  return want.filter((s) => found.has(s));
}

export type LinkResult = { summary: string; followUp?: string };

/** Read many links, four at a time. */
async function learnLinks(userId: string, links: string[]) {
  const mats: Material[] = [], failed: string[] = [];
  for (let i = 0; i < links.length; i += 4) {
    const res = await Promise.allSettled(links.slice(i, i + 4).map((u) => learnLink(userId, u)));
    res.forEach((r, k) => { if (r.status === "fulfilled") mats.push(r.value); else failed.push(`✗ ${links[i + k].slice(0, 80)} — couldn't read it: ${(r.reason as any)?.message ?? r.reason}`); });
  }
  return { mats, failed };
}

/** "Buys SOL after a 3% dip, sells at +5%, stop-loss −4%, $100 per trade, then repeats." */
export function planText(p: { syms: string[]; dip: number | null; tp: number | null; sl: number | null; amt: number | null }) {
  const coins = p.syms.length ? (p.syms.length > 4 ? `${p.syms.slice(0, 4).join(", ")} +${p.syms.length - 4} more` : p.syms.join(", ")) : "its coin";
  return `buy ${coins} ${p.dip ? `after a ${p.dip}% dip` : "right away"}, sell at ${p.tp ? `+${p.tp}%` : "its target"}${p.sl ? `, stop-loss −${p.sl}%` : ", no stop-loss"}${p.amt ? `, $${p.amt} per trade` : ""}, then repeat.`;
}

/**
 * Train one bot with more links (any number, any time — also while it runs). The bot keeps every link it has learned
 * from; its stop-loss / take-profit / dip / $ per trade are re-derived from all of them together (newest wins on
 * conflicts). Returns a line saying what the bot will now do.
 */
export async function trainBot(userId: string, botId: string, materialIds: string[]): Promise<string | null> {
  const bot = await one<any>("SELECT id, name, params, asset_ids, status FROM trading_bots WHERE id=$1 AND user_id=$2", [botId, userId]);
  if (!bot) return null;
  for (const id of materialIds) await q("INSERT INTO bot_training (bot_id, material_id, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [botId, id, userId]).catch(() => {});
  const all = await q<any>(`SELECT m.lessons FROM bot_training t JOIN training_materials m ON m.id=t.material_id WHERE t.bot_id=$1 ORDER BY t.created_at DESC`, [botId]);
  const rules = all.flatMap((m) => (m.lessons ?? []).map((l: any) => String(l.rule ?? "")).filter(Boolean));
  const e = lessonEdits(rules); // newest first → newest wins
  const before = bot.params ?? {};
  let changed = "";
  if (Object.keys(e).length) {
    await applyEdits(userId, [{ kind: "bot", id: botId, name: bot.name }], e);
    changed = ` (changed: ${fmtEdit(e)})`;
  } else await q("UPDATE trading_bots SET auto_training='on' WHERE id=$1", [botId]).catch(() => {});
  const after = (await one<any>("SELECT params FROM trading_bots WHERE id=$1", [botId]))?.params ?? before;
  const syms = (await q<any>("SELECT symbol FROM assets WHERE id = ANY($1::uuid[])", [bot.asset_ids ?? []]).catch(() => [])).map((x: any) => x.symbol);
  await q("INSERT INTO bot_activity_logs (bot_id, level, message, data) VALUES ($1,'instruction',$2,$3)", [botId, `Trained on ${materialIds.length} more link${materialIds.length === 1 ? "" : "s"} (${all.length} in total)${changed}`, JSON.stringify({ materialIds })]).catch(() => {});
  return `• ${bot.name} (${bot.status}) — trained on ${all.length} link${all.length === 1 ? "" : "s"} in total${changed || " (no exact numbers in these links, so Auto trainer uses them as guidance)"}. It will now: ${planText({ syms, dip: Number(after.dip_pct ?? 0) || null, tp: Number(after.take_profit_pct ?? 0) || null, sl: Number(after.stop_loss_pct ?? 0) || null, amt: Number(after.amount_usd ?? 0) || null })}`;
}

/** Bot page → "Train with links": learn every link pasted and train this bot with them. */
export async function trainBotWithLinks(userId: string, botId: string, text: string) {
  const links = extractLinks(text);
  if (!links.length) throw new Error("Paste one or more links (YouTube, articles, websites…).");
  const { mats, failed } = await learnLinks(userId, links);
  const plan = mats.length ? await trainBot(userId, botId, mats.map((m) => m.id)) : null;
  return { learned: mats.map((m) => ({ title: m.title, lessons: (m.lessons ?? []).length })), failed, plan };
}

export type TrainTarget = { kind: "bot" | "agent"; id: string; name: string };
/** Wait for an uploaded file (or any saved material) to be read, then return it like a learned link. */
async function learnMaterial(id: string): Promise<Material | null> {
  await Promise.race([processMaterial(id).catch(() => {}), new Promise((r) => setTimeout(r, 45_000))]);
  return one<Material>("SELECT id, kind, title, source_url, status, status_detail, summary, lessons, symbols, learned_by, tags FROM training_materials WHERE id=$1", [id]);
}
/**
 * opts.materialIds: uploaded files (Train tab) learned alongside the links.
 * opts.targets: train exactly these bots / AIs (picked in the Train tab) instead of reading names from the words.
 */
export async function linkCommand(userId: string, text: string, opts: { momo?: boolean; materialIds?: string[]; targets?: TrainTarget[] } = {}): Promise<LinkResult | null> {
  const links = extractLinks(text);
  if (!links.length && !opts.materialIds?.length) return null;
  const words = links.reduce((t, l) => t.split(l).join(" ").split(l.replace(/^https:\/\//, "")).join(" "), text).replace(/\s+/g, " ").trim();
  const w = words.toLowerCase();
  const wantCopy = /\b(copy|replicate|mimic|clone|make (?:a |me a )?bot|create (?:a )?bot|build (?:a )?bot|turn (?:it|this) into a bot)\b/.test(w);
  const wantExec = /\b(execute|trade (?:it|this|on it|that)|act on it|do (?:it|what it says)|buy|sell|place (?:the |a )?trade)\b/.test(w);
  const wantAdjust = !!opts.targets?.length || /\b(train|teach|adjust|tune|update|apply|change|improve|optimi[sz]e)\b/.test(w);
  const toBots = /\b(bots?|agents?|everything|all)\b/.test(w);
  const toSkills = /\bskills?\b/.test(w);
  const toAuton = /\bauton\b/.test(w);
  const toTomo = opts.momo || /\b(?:momo|tomo)\b|\badvis(?:or|er)\b/.test(w);

  const lines: string[] = [];
  const { mats, failed } = await learnLinks(userId, links);
  for (const id of opts.materialIds ?? []) {
    const m = await learnMaterial(id);
    if (m && m.status !== "error") mats.push(m); else failed.push(`✗ ${m?.title ?? "A file"} — couldn't read it${m?.status_detail ? `: ${m.status_detail}` : ""}`);
  }
  for (const f of failed) lines.push(f);
  if (!mats.length) return { summary: lines.join("\n") + "\nTry another link, or paste the text you want Merod to learn from." };

  const allRules = mats.flatMap((m) => (m.lessons ?? []).map((l: any) => String(l.rule ?? "")).filter(Boolean));
  const syms = await knownSymbols(mats.flatMap((m) => m.symbols ?? []), `${words} ${mats.map((m) => m.title).join(" ")}`);
  const edits = lessonEdits([words, ...allRules]);

  lines.push(`📚 What I learned${mats.length > 1 ? ` from ${mats.length} links` : ""}`);
  for (const m of mats) {
    const by = m.learned_by?.startsWith("anthropic:") ? "Claude" : m.learned_by?.startsWith("openai:") ? "ChatGPT" : "Merod's rule reader";
    const where = m.kind === "youtube" ? "YouTube" : m.source_url ? (() => { try { return new URL(m.source_url).hostname.replace(/^www\./, ""); } catch { return "link"; } })() : m.kind === "image" ? "picture" : m.kind === "video" ? "video file" : "file";
    lines.push(`• “${m.title}” (${where} · read by ${by})`);
    if (m.summary) lines.push(`  ${m.summary.replace(/\s+/g, " ").slice(0, mats.length > 3 ? 220 : 500)}`);
    const ls = (m.lessons ?? []).slice(0, mats.length > 3 ? 3 : 6);
    if (ls.length) for (const l of ls) lines.push(`   – ${String(l.rule).replace(/\s+/g, " ").slice(0, 220)}`);
    else if (m.status_detail) lines.push(m.status_detail);
  }
  if (syms.length) lines.push(`Coins/stocks it talks about: ${syms.slice(0, 10).join(", ")}`);
  if (Object.keys(edits).length) lines.push(`Numbers it uses: ${fmtEdit(edits)}`);

  // Everyone learns, Tomo included: tag it so the Advisor turns it into tips.
  for (const m of mats) await q("UPDATE training_materials SET tags = (SELECT array_agg(DISTINCT t) FROM unnest(tags || ARRAY['momo']) t) WHERE id=$1", [m.id]).catch(() => {});

  const did: string[] = [];
  const record: { agents?: number; skill?: string; auton?: boolean } = {};
  // Train / adjust bots & agents.
  const trainedPlans: string[] = [];
  if (wantAdjust && (toBots || (!toSkills && !toAuton && !toTomo))) {
    const named = opts.targets?.length ? opts.targets : await parseTargets(userId, words).catch(() => null);
    // A named bot gets trained; "my bots / all bots" trains every bot; otherwise ask which one (never all by accident).
    const targets = named?.length ? named : toBots ? await parseTargets(userId, "all bots and agents").catch(() => null) : null;
    if (!named?.length && !toBots) did.push("Which bot should learn this? Say “train <bot name> with this”, or “train my bots on it” for all of them.");
    const bots = (targets ?? []).filter((x) => x.kind === "bot");
    for (const b of bots) {
      const r = await trainBot(userId, b.id, mats.map((m) => m.id));
      if (r) trainedPlans.push(r);
    }
    const agents = (targets ?? []).filter((x) => x.kind === "agent");
    if (agents.length && Object.keys(edits).length) {
      const res = await applyEdits(userId, agents, edits);
      record.agents = agents.length;
      did.push(`AI bots tuned with ${fmtEdit(edits)}:`, ...res.map((l) => `  ${l}`));
    }
    if (toBots && !targets?.length) did.push("You have no bots to train yet — say “make this bot” to create one from it.");
  }
  // Skills.
  if (toSkills) {
    const { createSkill } = await import("./skills");
    const body = [`From ${mats.map((m) => `“${m.title}”`).join(", ")}:`, ...allRules.slice(0, 8)].join(" ").slice(0, 1900);
    try {
      const r = await createSkill(userId, `Learned: ${mats[0].title}`.slice(0, 60), allRules.length ? body : `${body} ${mats.map((m) => m.summary ?? "").join(" ")}`.slice(0, 1900));
      record.skill = r.skill.name;
      did.push(`Made a skill “${r.skill.name}”${r.enforced?.length ? ` (enforces: ${r.enforced.join("; ")})` : ""}.`, ...(r.applied ?? []).map((l: string) => `  ${l}`));
    } catch (e: any) { did.push(`Couldn't make a skill: ${e.message}`); }
  }
  // Auton.
  if (toAuton) {
    const s = await one<any>("SELECT goals, memory FROM auton_settings WHERE user_id=$1", [userId]);
    const goal = `Learned from ${mats.map((m) => m.title).join(", ").slice(0, 120)}${syms.length ? ` — focus on ${syms.slice(0, 6).join(", ")}` : ""}${Object.keys(edits).length ? ` — use ${fmtEdit(edits)}` : ""}`;
    const goals = [goal, String(s?.goals ?? "")].filter(Boolean).join("\n").slice(0, 1000);
    const memory = { ...(s?.memory ?? {}), lessons: [...allRules.slice(0, 10), ...((s?.memory?.lessons as string[]) ?? [])].slice(0, 30), focus_symbols: syms.slice(0, 10) };
    await q(`INSERT INTO auton_settings (user_id, goals, memory) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET goals=$2, memory=$3`, [userId, goals, JSON.stringify(memory)]);
    record.auton = true;
    did.push(`Auton trained: new goal “${goal.slice(0, 160)}”. It uses these lessons on its next check.`);
  }
  if (toTomo) did.push("Tomo studied it and will give you tips from it in the Advisor.");

  // Copy → a bot; execute → a trade. Both go through the normal prompt pipeline (same approvals and limits).
  const amt = Number(words.match(/\$\s?(\d[\d,]*(?:\.\d+)?)/)?.[1]?.replace(/,/g, "") ?? edits.amountUsd ?? 100);
  const sym = syms[0];
  let followUp: string | undefined;
  if ((wantCopy || wantExec) && !sym) did.push("It doesn't name a coin or stock Merod can trade, so tell me which one (e.g. “copy this on SOL”).");
  else if (wantCopy) {
    followUp = `buy $${amt} of ${sym} at a ${edits.dipPct ?? 3}% dip and sell at a ${edits.takeProfitPct ?? 5}% increase${edits.stopLossPct ? `, stop loss ${edits.stopLossPct}%` : ""}, then repeat`;
    // The new bot remembers these links once it's created (also if its plan card is approved later).
    await q("INSERT INTO bot_training_pending (user_id, prompt, material_ids) VALUES ($1,$2,$3)", [userId, followUp, mats.map((m) => m.id)]).catch(() => {});
  }
  else if (wantExec) followUp = /\bsell\b/.test(w) ? `sell ${sym}` : `buy $${amt} of ${sym}${edits.stopLossPct ? ` with a ${edits.stopLossPct}% stop loss` : ""}${edits.takeProfitPct ? ` and ${edits.takeProfitPct}% take profit` : ""}`;
  if (followUp) did.push(`${wantCopy ? "Copying its strategy into a bot" : "Acting on it"}: “${followUp}”.`);

  // Remember what each link was taught to (Tomo → Learned tab).
  const appliedTo = { at: new Date().toISOString(), bots: trainedPlans.length, ...record, tomo: true, symbols: syms.slice(0, 8), edits };
  for (const m of mats) await q("UPDATE training_materials SET applied_to = applied_to || $2::jsonb WHERE id=$1", [m.id, JSON.stringify(appliedTo)]).catch(() => {});

  // ⚙️ What Tomo is doing with it comes FIRST, then what it learned.
  const act: string[] = ["⚙️ What I'm doing with it"];
  const changedBots = trainedPlans.filter((p) => /\(changed: /.test(p));
  if (trainedPlans.length) {
    act.push(`• Trained ${trainedPlans.length} bot${trainedPlans.length === 1 ? "" : "s"}: ${changedBots.length ? `${changedBots.length} got new settings (${fmtEdit(edits)})` : "no exact numbers in these sources, so they use the lessons as guidance (their Auto trainer reads them)"}.`);
    for (const p of (changedBots.length ? changedBots : trainedPlans).slice(0, 5)) act.push(`   ${p.replace(/^•\s*/, "– ")}`);
    if (trainedPlans.length > 5) act.push(`   …and ${trainedPlans.length - 5} more, the same way.`);
  } else if (wantAdjust && Object.keys(edits).length === 0 && !did.length) act.push("• No bots changed: these sources don't state exact numbers (stop-loss, take-profit, dip, $ per trade).");
  for (const d of did) act.push(d.startsWith("  ") ? d : `• ${d}`);
  if (sym || Object.keys(edits).length) act.push(`• A bot trained on this would: ${planText({ syms: sym ? [sym] : [], dip: edits.dipPct ?? 3, tp: edits.takeProfitPct ?? 5, sl: edits.stopLossPct ?? null, amt })}${trainedPlans.length || wantCopy ? "" : " — say “make this bot” to create it."}`);
  act.push("• Every AI (Modo, ChatGPT, Claude, Auton) and Tomo's tips use these lessons from now on, and new bots start out knowing them.");
  const thin = mats.filter((m) => m.kind === "youtube" && !(m.lessons ?? []).length);
  if (thin.length) act.push(`• ${thin.length === mats.length ? "YouTube only shared" : `${thin.length} video${thin.length === 1 ? "" : "s"}: YouTube only shared`} the title${thin.length === 1 ? "" : "s"}, so there were no rules to apply yet. To teach the full strategy, open the video → ⋯ → Show transcript, copy it, and paste it here.`);
  return { summary: [...act, "", ...lines].join("\n"), followUp };
}

/**
 * Train tab → Summary: read the links / files and say what Merod learned and exactly what pressing Train would do,
 * without changing anything. Materials read here stay switched off (not used by any AI) until Train is pressed.
 */
export async function previewTraining(userId: string, text: string, opts: { materialIds?: string[]; target: string; targets?: TrainTarget[] }) {
  const links = extractLinks(text);
  const before = new Map((await q<any>("SELECT id, active FROM training_materials WHERE user_id=$1 AND source_url = ANY($2)", [userId, links]).catch(() => [])).map((r) => [r.id, r.active]));
  const { mats, failed } = await learnLinks(userId, links);
  for (const id of opts.materialIds ?? []) {
    const m = await learnMaterial(id);
    if (m && m.status !== "error") mats.push(m); else failed.push(`${m?.title ?? "A file"}: couldn't read it${m?.status_detail ? ` (${m.status_detail})` : ""}`);
  }
  // Nothing is applied by a preview: switch off anything this preview newly saved.
  for (const m of mats) if (!before.get(m.id)) await q("UPDATE training_materials SET active=false WHERE id=$1 AND user_id=$2", [m.id, userId]).catch(() => {});
  const words = links.reduce((t, l) => t.split(l).join(" "), text).replace(/\s+/g, " ").trim();
  const rules = mats.flatMap((m) => (m.lessons ?? []).map((l: any) => String(l.rule ?? "")).filter(Boolean));
  const edits = lessonEdits([words, ...rules]);
  const syms = await knownSymbols(mats.flatMap((m) => m.symbols ?? []), `${words} ${mats.map((m) => m.title).join(" ")}`);
  const learned = mats.map((m) => ({
    id: m.id, title: m.title,
    where: m.kind === "youtube" ? "YouTube" : m.source_url ? (() => { try { return new URL(m.source_url).hostname.replace(/^www\./, ""); } catch { return "link"; } })() : m.kind === "image" ? "picture" : m.kind === "video" ? "video file" : "file",
    summary: m.summary ? m.summary.replace(/\s+/g, " ").slice(0, 600) : null,
    lessons: (m.lessons ?? []).slice(0, 8).map((l: any) => String(l.rule).replace(/\s+/g, " ").slice(0, 240)),
  }));

  // What Train would do, target by target.
  const actions: { title: string; lines: string[] }[] = [];
  const t = opts.target;
  const fmtChange = async (kind: "bot" | "agent", id: string) => {
    if (!Object.keys(edits).length) return "no exact numbers in these sources, so it uses the lessons as guidance";
    if (kind === "bot") {
      const b = await one<any>("SELECT params FROM trading_bots WHERE id=$1 AND user_id=$2", [id, userId]);
      const p = b?.params ?? {};
      const KEY: Record<string, [string, string, string]> = { stopLossPct: ["stop_loss_pct", "stop-loss", "%"], takeProfitPct: ["take_profit_pct", "take-profit", "%"], dipPct: ["dip_pct", "buy dip", "%"], amountUsd: ["amount_usd", "$ per trade", "$"] };
      return Object.entries(edits).filter(([k]) => KEY[k]).map(([k, v]) => { const [col, label, u] = KEY[k]; const cur = p[col]; const f = (x: any) => (x == null || x === "" ? "none" : u === "$" ? `$${x}` : `${x}%`); return `${label} ${f(cur)} → ${f(v)}`; }).join(", ") || fmtEdit(edits);
    }
    return fmtEdit(edits);
  };
  if (t === "pick" || t === "bots" || t === "everything") {
    const list = t === "pick" ? (opts.targets ?? []) : ((await parseTargets(userId, "all bots and agents").catch(() => null)) ?? []);
    const lines: string[] = [];
    for (const x of list.slice(0, 25)) lines.push(`${x.name} (${x.kind === "agent" ? "AI" : "bot"}): ${await fmtChange(x.kind as any, x.id)}`);
    if (list.length > 25) lines.push(`…and ${list.length - 25} more ${t === "pick" ? "picked" : "bots & AIs"}, the same way`);
    if (!list.length) lines.push(t === "pick" ? "No bots or AIs picked yet" : "You have no bots or AIs yet");
    actions.push({ title: t === "pick" ? `Train the ${list.length} bot${list.length === 1 ? "" : "s"} / AI${list.length === 1 ? "" : "s"} you picked` : `Train all ${list.length} bots & AIs`, lines });
  }
  if (t === "everything" || t === "auton") {
    actions.push({ title: "Auton", lines: [`New goal: learned from ${mats.map((m) => m.title).join(", ").slice(0, 120)}${syms.length ? ` — focus on ${syms.slice(0, 6).join(", ")}` : ""}${Object.keys(edits).length ? ` — use ${fmtEdit(edits)}` : ""}`, `Adds ${Math.min(rules.length, 10)} lesson${Math.min(rules.length, 10) === 1 ? "" : "s"} to its memory`] });
  }
  if (t === "everything" || t === "momo") actions.push({ title: "Tomo (Advisor)", lines: ["Studies these sources and gives you tips from them"] });
  if (t === "skill") {
    const { extractRules, describeRules } = await import("./skills");
    const body = [`From ${mats.map((m) => `“${m.title}”`).join(", ")}:`, ...rules.slice(0, 8)].join(" ");
    const enf = describeRules(extractRules(body));
    actions.push({ title: `Make a skill “Learned: ${(mats[0]?.title ?? "").slice(0, 40)}”`, lines: enf.length ? enf.map((e) => `Enforces: ${e}`) : ["Guides the AIs' decisions (nothing in it Merod can lock in as a hard rule)"] });
  }
  actions.push({ title: "Every AI", lines: ["Modo, ChatGPT, Claude, Auton and Tomo use these lessons from now on (saved in Teach Merod, where you can turn any off)"] });
  if (Object.keys(edits).length) actions.unshift({ title: "Numbers found", lines: [fmtEdit(edits)] });
  if (syms.length) actions.unshift({ title: "Coins / stocks it talks about", lines: [syms.slice(0, 12).join(", ")] });
  return { learned, failed, actions, materialIds: mats.map((m) => m.id) };
}
