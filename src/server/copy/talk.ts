import "@/lib/server-only-shim";
import { one, q } from "../db";

/**
 * Mimic in Talk: see, monitor and control every mimicked wallet / trader from the prompt box.
 *   "how are my mimics doing" / "show my mimicked wallets" / "mimic status"  → a report per wallet
 *   "pause mimic 9936" / "resume mimic all" / "stop mimicking all"            → pause / resume
 *   "set mimic budget to $100" / "set mimic budget for 9936 to $50"          → budget per wallet
 * Owner only (Mimic is the owner's feature). Returns null when the text isn't about managing Mimic.
 */
const MIMIC = /\b(mimic(?:s|ked|king)?|copied wallets?|copy[- ]?trad(?:e|ing|es)|copies|wallets? (?:i(?:'m| am) )?(?:mimic|copy)(?:ing)?)\b/i;
const usd = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function isMimicTalk(text: string) {
  const t = text.toLowerCase();
  if (!MIMIC.test(t)) return false;
  if (/\b(top|best|most profitable|biggest|highest)\b|\bearners?\b/.test(t) && !/\b(which|my)\b[^.]*\b(copied|mimic(?:ked)?)\b/.test(t)) return false; // "mimic the top 5 wallets" = start new mimics (handled elsewhere)
  if (/\b[1-9A-HJ-NP-Za-km-z]{32,44}\b|\b0x[0-9a-fA-F]{40}\b/.test(text)) return false; // full addresses: the wallet commands handle them (mimic / stop / stats)
  return /\b(how|status|doing|show|list|see|monitor|which|what|report|pause|resume|stop|start|turn (?:on|off)|budget|performance|profit|pnl|p&l|errors?|working|trades?|history|recent|latest|copied|info|details?)\b/.test(t);
}

async function follows(userId: string) {
  return q<any>(
    `SELECT f.id, f.label, f.kind, f.wallet_address, f.status, f.mode, f.sizing, f.fixed_usd, f.percent, f.max_daily_usd, f.budget_usd, f.last_error, f.last_checked_at,
            (SELECT count(*)::int FROM copy_trade_events e WHERE e.follow_id=f.id AND e.status='copied' AND e.created_at > now() - interval '24 hours') AS copied_24h,
            (SELECT count(*)::int FROM copy_trade_events e WHERE e.follow_id=f.id AND e.status='skipped' AND e.created_at > now() - interval '24 hours') AS skipped_24h,
            (SELECT max(e.leader_at) FROM copy_trade_events e WHERE e.follow_id=f.id) AS last_trade_at,
            (SELECT COALESCE(sum(o.realized_pnl),0) FROM orders o WHERE o.source='copy' AND o.source_ref=f.id::text AND o.side='sell' AND o.status IN ('filled','partially_filled')) AS realized,
            (SELECT COALESCE(sum(o.realized_pnl),0) FROM orders o WHERE o.source='copy' AND o.source_ref=f.id::text AND o.side='sell' AND o.status IN ('filled','partially_filled') AND o.updated_at > now() - interval '24 hours') AS realized_24h,
            (SELECT COALESCE(sum(x.q * a.last_price),0) FROM (SELECT o.asset_id, sum(CASE WHEN o.side='buy' THEN o.filled_quantity ELSE -o.filled_quantity END) AS q
                FROM orders o WHERE o.source='copy' AND o.source_ref=f.id::text AND o.status IN ('filled','partially_filled') GROUP BY o.asset_id) x JOIN assets a ON a.id=x.asset_id WHERE x.q > 0) AS held_value,
            (SELECT COALESCE(sum(CASE WHEN o.side='buy' THEN o.filled_quantity*o.avg_fill_price ELSE -(o.filled_quantity*o.avg_fill_price - o.realized_pnl) END),0)
               FROM orders o WHERE o.source='copy' AND o.source_ref=f.id::text AND o.status IN ('filled','partially_filled')) AS in_play
       FROM copy_follows f WHERE f.follower_id=$1 ORDER BY f.status, f.created_at DESC`, [userId]);
}

/** Which follows a command points at: "all", or a label / address fragment ("9936", "L3QK", "@handle"). */
function pick(list: any[], t: string) {
  if (/\b(all|every|everything|each)\b/.test(t)) return list;
  const words = t.match(/[a-z0-9@]{4,}/gi) ?? [];
  const hit = list.filter((f) => words.some((w) => !MIMIC.test(w) && !/^(pause|resume|stop|start|budget|mimic|wallet|wallets|trader|traders)$/i.test(w)
    && (String(f.label).toLowerCase().includes(w.toLowerCase()) || String(f.wallet_address ?? "").toLowerCase().includes(w.toLowerCase()))));
  return hit;
}

function fixFor(err: string) {
  const e = err.toLowerCase();
  if (e.includes("helius") && /429|max usage|limit|credits/.test(e)) return "Fix: Helius ran out of requests: upgrade the plan or make a new key at dashboard.helius.dev, then paste it in Admin → Integrations.";
  if (e.includes("helius")) return "Fix: check the Helius key in Admin → Integrations (dashboard.helius.dev).";
  if (e.includes("birdeye")) return "Fix: check the Birdeye plan/key at bds.birdeye.so, then Admin → Integrations.";
  return "";
}

export async function mimicTalk(userId: string, text: string): Promise<string | null> {
  if (!isMimicTalk(text)) return null;
  const role = (await one<{ role: string }>("SELECT role FROM users WHERE id=$1", [userId]))?.role;
  if (role !== "super_admin") return "Mimic trading is only available on the platform owner's account.";
  const t = text.toLowerCase();
  const list = await follows(userId);
  if (!list.length) return "You're not mimicking anyone yet. Try “copy the top 5 most profitable wallets, put $100 in each”, or paste a Solana wallet address with “mimic”.";

  // Pause / resume.
  const verb = /\b(pause|stop|turn off|disable)\b/.test(t) ? "paused" : /\b(resume|start|turn on|enable|unpause)\b/.test(t) ? "active" : null;
  if (verb) {
    const targets = pick(list, t);
    if (!targets.length) return `Which one? Say “${verb === "paused" ? "pause" : "resume"} mimic all”, or part of its name/address, e.g. “${verb === "paused" ? "pause" : "resume"} mimic ${String(list[0].label).replace(/^Solana /, "").slice(0, 4)}”.`;
    await q("UPDATE copy_follows SET status=$3 WHERE follower_id=$1 AND id = ANY($2::uuid[])", [userId, targets.map((f) => f.id), verb]);
    return `${verb === "paused" ? "Paused" : "Resumed"} ${targets.length === list.length ? `all ${targets.length} mimics` : targets.map((f) => f.label).join(", ")}.${verb === "paused" ? " Coins they already bought stay in your account." : ""}`;
  }

  // Budget per wallet.
  // The dollar amount ("$150" or "150$"), wherever it is ("set mimic budget for 9936 to $150").
  const amts = [...t.matchAll(/\$\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?\$/g)];
  const b = amts.length ? amts[amts.length - 1] : null;
  if (b && /\bbudget\b/.test(t)) {
    const amount = Number(b[1] ?? b[2]);
    const named = pick(list, t.replace(/\$?\s?\d+(\.\d+)?\s?\$?/g, " "));
    const targets = named.length ? named : list;
    await q("UPDATE copy_follows SET budget_usd=$3, sizing=CASE WHEN sizing='percent' THEN 'fixed' ELSE sizing END, fixed_usd=CASE WHEN sizing='percent' OR fixed_usd > $3 THEN GREATEST(1, $3/4) ELSE fixed_usd END WHERE follower_id=$1 AND id = ANY($2::uuid[])", [userId, targets.map((f) => f.id), amount]);
    return `Budget set to ${usd(amount)} for ${targets.length === list.length ? `all ${targets.length} mimics` : targets.map((f) => f.label).join(", ")}: each copied buy is up to ${usd(Math.max(1, amount / 4))}, and at most ${usd(amount)} is in play with each wallet at once.`;
  }

  // Mimic trades: "show my mimic trades", "recent copied trades from 9936", "mimic trade history".
  if (/\b(trades?|history|recent|latest|copied|fills?)\b/.test(t) && !/\bhow (?:are|is)\b/.test(t)) {
    const who = pick(list, t);
    const ids = (who.length && who.length < list.length ? who : list).map((f) => f.id);
    const ev = await q<any>(
      `SELECT e.created_at, e.side, e.symbol, e.status, e.reason, e.leader_qty, e.leader_price, e.copy_notional, f.label,
              o.avg_fill_price AS px, o.filled_quantity AS qty, o.realized_pnl AS pnl
         FROM copy_trade_events e JOIN copy_follows f ON f.id=e.follow_id LEFT JOIN orders o ON o.id=e.follower_order_id
        WHERE e.follow_id = ANY($1::uuid[]) ORDER BY e.created_at DESC LIMIT 25`, [ids]);
    if (!ev.length) return "No mimic trades yet: the wallets you copy haven't traded since you started (or Helius can't read them; say “mimic status”).";
    const px = (n: any) => (Number(n) >= 1 ? `$${Number(n).toFixed(2)}` : `$${Number(n).toPrecision(4)}`);
    const sold = ev.filter((e) => e.side === "sell" && Number(e.qty) > 0);
    const out = [`🪞 Last ${ev.length} mimic trades${who.length && who.length < list.length ? ` (${who.map((f) => f.label).join(", ")})` : ""}: ${ev.filter((e) => e.status === "copied").length} copied, ${ev.filter((e) => e.status !== "copied").length} skipped/failed${sold.length ? `; profit on these sales ${usd(sold.reduce((s, e) => s + Number(e.pnl ?? 0), 0))}` : ""}.`, ""];
    for (const e of ev) {
      const when = new Date(e.created_at).toUTCString().slice(17, 22);
      const mine = Number(e.qty) > 0 ? `you ${e.side === "sell" ? "sold" : "bought"} ${e.copy_notional ? usd(Number(e.copy_notional)) : ""} @ ${px(e.px)}${e.side === "sell" ? ` → ${Number(e.pnl) >= 0 ? "+" : ""}${usd(Number(e.pnl ?? 0))}` : ""}` : `${e.status}${e.reason ? `: ${String(e.reason).slice(0, 70)}` : ""}`;
      out.push(`• ${when} UTC · ${e.label}: ${e.side.toUpperCase()} ${e.symbol ?? "?"}${e.leader_price ? ` @ ${px(e.leader_price)}` : ""} → ${mine}`);
    }
    out.push("", "Say “mimic status” for each wallet's totals, or “mimic trades from 9936” for one wallet.");
    return out.join("\n");
  }

  // Status report.
  const named = pick(list, t);
  const shown = (named.length && named.length < list.length ? named : list);
  const active = list.filter((f) => f.status === "active").length;
  const tot = (k: string) => list.reduce((s, f) => s + Number(f[k] ?? 0), 0);
  const errs = list.filter((f) => f.status === "active" && f.last_error);
  const lines = [
    `🪞 Mimic: ${active} running of ${list.length}. Profit from sold copies: ${usd(tot("realized_24h"))} today, ${usd(tot("realized"))} all time. Still held from copies: ${usd(tot("held_value"))} (cost ${usd(Math.max(0, tot("in_play")))}).`,
  ];
  if (errs.length) {
    const first = String(errs[0].last_error);
    lines.push(`⚠ ${errs.length} can't read their wallet right now: “${first.slice(0, 90)}”. ${fixFor(first)}`);
  }
  lines.push("");
  for (const f of [...shown].sort((a, b) => Number(b.realized) - Number(a.realized)).slice(0, 15)) {
    const size = f.budget_usd > 0 ? `${usd(Number(f.budget_usd))} budget (${usd(Math.max(0, Number(f.in_play)))} in use)` : f.sizing === "fixed" ? `${usd(Number(f.fixed_usd))} per buy` : `${Number(f.percent)}% of their size`;
    lines.push(`• ${f.label} — ${f.status === "active" ? "running" : f.status}${f.mode === "watch" ? " (watch only)" : ""} · ${size} · today: ${f.copied_24h} copied, ${f.skipped_24h} skipped · profit ${usd(Number(f.realized_24h))} today / ${usd(Number(f.realized))} all · holding ${usd(Number(f.held_value))}${f.last_trade_at ? ` · their last trade ${new Date(f.last_trade_at).toUTCString().slice(5, 22)} UTC` : ""}${f.last_error && f.status === "active" ? ` · ⚠ ${String(f.last_error).slice(0, 60)}` : ""}`);
  }
  if (shown.length > 15) lines.push(`…and ${shown.length - 15} more.`);
  lines.push("", "Say “pause mimic all”, “resume mimic 9936”, “set mimic budget to $100”, or open Mimic in the window (bottom left) for charts.");
  return lines.join("\n");
}
