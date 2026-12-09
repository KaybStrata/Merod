import "@/lib/server-only-shim";
import webpush from "web-push";
import { one, q } from "./db";
import { decrypt, encrypt } from "./crypto";

/**
 * Lock-screen notifications (Web Push). Works on iPhone for Merod added to the Home Screen (iOS 16.4+), and on
 * Android / desktop browsers. The server keys are made once and kept encrypted in the database (no setup needed).
 * Each kind can be switched off; busy bots are rate-limited so a phone never gets flooded.
 */
type Keys = { publicKey: string; privateKey: string };
let cached: Keys | null = null;
export async function vapidKeys(): Promise<Keys> {
  if (cached) return cached;
  const row = await one<any>("SELECT value_enc FROM app_secrets WHERE key='vapid'");
  if (row) { cached = JSON.parse(decrypt(row.value_enc, "app:vapid")); return cached!; }
  const k = webpush.generateVAPIDKeys();
  await q("INSERT INTO app_secrets (key, value_enc) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING", [encrypt(JSON.stringify(k), "app:vapid")]);
  const again = await one<any>("SELECT value_enc FROM app_secrets WHERE key='vapid'");
  cached = JSON.parse(decrypt(again!.value_enc, "app:vapid"));
  return cached!;
}

export async function saveSubscription(userId: string, sub: { endpoint: string; keys: { p256dh: string; auth: string } }, device?: string) {
  if (!/^https:\/\//.test(sub.endpoint)) throw new Error("Bad push address");
  await q(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4, device=$5, failures=0`, [userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, (device ?? "").slice(0, 120)]);
}
export async function removeSubscription(userId: string, endpoint: string) {
  await q("DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2", [userId, endpoint]);
}

export type PushPrefs = { trades: "all" | "real" | "off"; profits: boolean; alerts: boolean; approvals: boolean; bots: boolean; auton: boolean; allsee: boolean; mimic: boolean; money: boolean; security: boolean; summary: boolean; other: boolean };
// Default: only "profit made" (plus security: sign-ins and password changes). Everything else can be switched on.
export const DEFAULT_PREFS: PushPrefs = { trades: "off", profits: true, alerts: false, approvals: false, bots: false, auton: false, allsee: false, mimic: false, money: false, security: true, summary: false, other: false };
export const ONLY_PROFITS: Partial<PushPrefs> = { ...DEFAULT_PREFS };

/** Which switch a notification kind belongs to. */
function category(kind: string): keyof PushPrefs {
  if (kind === "fill") return "trades";
  if (kind === "profit") return "profits";
  if (kind === "alert" || kind === "system" || kind === "signal") return "alerts";
  if (kind === "approval") return "approvals";
  if (kind === "bot" || kind === "auto" || kind === "update" || kind === "review" || kind === "advisor" || kind === "agent" || kind === "schedule") return "bots";
  if (kind === "auton") return "auton";
  if (kind === "funding" || kind === "e_wallet") return "money";
  if (kind === "security") return "security";
  if (kind === "summary") return "summary";
  if (kind === "allsee") return "allsee";
  if (kind === "copy") return "mimic";
  return "other";
}

// Rate limit per user and kind (in this process): at most one push per kind every 30s; the rest are counted and
// mentioned in the next one ("+4 more").
const last = new Map<string, { at: number; skipped: number }>();
const GAP_MS = 30_000;

/**
 * Send one lock-screen notification to every device of this user (and, for a sub-account, to the main account's
 * devices too, labelled with the sub-account's name). `real` marks real-money trades (for the "real money only" choice).
 */
export async function sendPush(userId: string, kind: string, title: string, body = "", link?: string | null, o?: { real?: boolean; force?: boolean }) {
  try {
    const u = await one<any>("SELECT push_prefs, parent_user_id, profile_name FROM users WHERE id=$1", [userId]);
    if (!u) return 0;
    const prefs: PushPrefs = { ...DEFAULT_PREFS, ...(u.push_prefs ?? {}) };
    const cat = category(kind);
    if (!o?.force) {
      if (cat === "trades" ? prefs.trades === "off" || (prefs.trades === "real" && !o?.real) : !prefs[cat]) return 0;
      const key = `${userId}:${kind}`, now = Date.now(), l = last.get(key);
      if (l && now - l.at < GAP_MS && cat !== "security" && cat !== "approvals") { l.skipped++; return 0; }
      if (l?.skipped) body = `${body}${body ? " · " : ""}+${l.skipped} more`;
      last.set(key, { at: now, skipped: 0 });
    }
    const owners = [userId, ...(u.parent_user_id ? [u.parent_user_id] : [])];
    const subs = await q<any>("SELECT id, user_id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ANY($1::uuid[])", [owners]);
    if (!subs.length) return 0;
    const k = await vapidKeys();
    let sent = 0;
    for (const s of subs) {
      const label = s.user_id !== userId && u.profile_name ? `[${u.profile_name}] ` : "";
      const payload = JSON.stringify({ title: `${label}${title}`.slice(0, 120), body: body.slice(0, 300), url: link || "/", tag: kind });
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
          { vapidDetails: { subject: "mailto:notifications@merod.app", publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 3600, urgency: cat === "alerts" || cat === "approvals" || cat === "security" ? "high" : "normal" });
        sent++;
        await q("UPDATE push_subscriptions SET last_ok_at=now(), failures=0 WHERE id=$1", [s.id]);
      } catch (e: any) {
        // Gone (app deleted / permission removed): forget this device. Other errors: count and drop after 10.
        if (e?.statusCode === 404 || e?.statusCode === 410) await q("DELETE FROM push_subscriptions WHERE id=$1", [s.id]);
        else await q("UPDATE push_subscriptions SET failures=failures+1 WHERE id=$1", [s.id]).then(() => q("DELETE FROM push_subscriptions WHERE id=$1 AND failures >= 10", [s.id]));
      }
    }
    return sent;
  } catch (e: any) { console.error("[push]", e?.message); return 0; }
}

/** Daily recap at about 8pm in each user's own time zone: sold profit, trades and what's held. Runs from the worker. */
export async function dailyRecaps() {
  const due = await q<any>(`SELECT u.id, COALESCE(p.timezone, 'UTC') AS tz FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id
    WHERE u.status='active' AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = COALESCE(u.parent_user_id, u.id) OR s.user_id = u.id)
      AND extract(hour FROM now() AT TIME ZONE COALESCE(p.timezone, 'UTC')) = 20
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id=u.id AND n.kind='summary' AND n.created_at > now() - interval '20 hours')`).catch(() => []);
  for (const u of due) {
    const r = await one<any>(`SELECT COALESCE(SUM(realized_pnl) FILTER (WHERE side='sell'),0) AS pnl, count(*) FILTER (WHERE side='sell')::int AS sells,
        count(*) FILTER (WHERE side='buy')::int AS buys, count(*) FILTER (WHERE side='sell' AND realized_pnl > 0)::int AS wins
      FROM orders WHERE user_id=$1 AND status IN ('filled','partially_filled') AND updated_at > now() - interval '24 hours'`, [u.id]);
    if (!r || (!r.sells && !r.buys)) continue;
    const pnl = Number(r.pnl);
    const title = `Today: ${pnl >= 0 ? "+" : "−"}$${Math.abs(pnl).toFixed(2)} sold profit`;
    const body = `${r.sells} sale${r.sells === 1 ? "" : "s"} (${r.wins} won) · ${r.buys} buy${r.buys === 1 ? "" : "s"}. Tap for the full picture.`;
    // Kept in your notifications list too (and that marks today's recap as sent).
    await q("INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1,'summary',$2,$3,'/portfolio')", [u.id, title, body]);
    await sendPush(u.id, "summary", title, body, "/portfolio");
  }
  return due.length;
}
