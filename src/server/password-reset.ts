import "@/lib/server-only-shim";
import { one, q, tx } from "./db";
import { HttpError } from "./errors";
import { audit } from "./audit";
import { hashPassword, randomToken, sha256 } from "./crypto";

/**
 * Forgot password.
 *  - requestReset: always answers the same way (never says whether an account exists). For a real account it makes a
 *    one-time link (30 minutes; only its hash is stored) and emails it (Resend: RESEND_API_KEY, EMAIL_FROM).
 *    With no email service set up yet, the link for the OWNER account is written to the server log instead, so the
 *    owner can read it in Railway (web service → Logs); nobody else's link is ever logged.
 *  - resetPassword: checks the link (unused, not expired), asks for the 2FA code when 2FA is on, sets the new password,
 *    uses up the link and signs out every session.
 */
const TTL_MIN = 30;

/** Where links point: APP_URL, else Railway's public domain, else this request's own address (local dev). */
export function appUrl(reqUrl?: string) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, "");
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  try { const u = new URL(reqUrl ?? ""); if (/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) return u.origin; } catch { /* ignore */ }
  return "http://localhost:3000";
}

async function sendEmail(to: string, subject: string, text: string, html: string) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || "Merod <onboarding@resend.dev>", to: [to], subject, text, html }),
  }).catch((e) => { console.error("[auth] email send failed:", e?.message); return null; });
  // Resend's own error (e.g. sender domain not verified) — never the link itself.
  if (r && !r.ok) console.error(`[auth] email send refused by Resend (${r.status}): ${(await r.text().catch(() => "")).slice(0, 300)}`);
  return !!r?.ok;
}

export async function requestReset(email: string, ip: string, reqUrl?: string) {
  const u = await one<any>("SELECT id, email, status, role FROM users WHERE lower(email)=lower($1)", [email.trim()]);
  if (!u || u.status !== "active") { await audit({ actorType: "system", action: "auth.reset_requested_unknown", data: {}, ip }); return; }
  // One live link at a time.
  await q("UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [u.id]);
  const token = randomToken();
  await q("INSERT INTO password_resets (user_id, token_hash, expires_at, ip) VALUES ($1,$2, now() + make_interval(mins => $3), $4)", [u.id, sha256(token), TTL_MIN, ip]);
  const link = `${appUrl(reqUrl)}/reset?token=${encodeURIComponent(token)}`;
  const sent = await sendEmail(u.email, "Reset your Merod password",
    `Someone (hopefully you) asked to reset your Merod password.\n\nSet a new one here (works once, for ${TTL_MIN} minutes):\n${link}\n\nIf it wasn't you, ignore this email; your password stays the same.`,
    `<p>Someone (hopefully you) asked to reset your Merod password.</p><p><a href="${link}">Set a new password</a> (works once, for ${TTL_MIN} minutes).</p><p>If it wasn't you, ignore this email; your password stays the same.</p>`);
  if (!sent && u.role === "super_admin") {
    // No email service yet: the owner can open the link from Railway → web service → Logs.
    console.warn(`[auth] Password reset link for the owner account (works once, ${TTL_MIN} min; set RESEND_API_KEY to get it by email instead): ${link}`);
  }
  await audit({ actorType: "user", actorId: u.id, userId: u.id, action: "auth.reset_requested", data: { emailed: sent }, ip });
  void import("./push").then(({ sendPush }) => sendPush(u.id, "security", "Password reset requested", `From ${ip}. Not you? Ignore it; your password stays the same.`, "/settings?tab=security")).catch(() => {});
}

export async function resetInfo(token: string) {
  const r = await one<any>("SELECT u.totp_enabled FROM password_resets p JOIN users u ON u.id=p.user_id WHERE p.token_hash=$1 AND p.used_at IS NULL AND p.expires_at > now()", [sha256(token)]);
  return r ? { valid: true, needsCode: !!r.totp_enabled } : { valid: false, needsCode: false };
}

export async function resetPassword(token: string, password: string, code: string | undefined, ip: string) {
  if (password.length < 10) throw new HttpError(400, "Use at least 10 characters.");
  const r = await one<any>("SELECT p.id, p.user_id, u.totp_enabled, u.role FROM password_resets p JOIN users u ON u.id=p.user_id WHERE p.token_hash=$1 AND p.used_at IS NULL AND p.expires_at > now()", [sha256(token)]);
  if (!r) throw new HttpError(400, "This reset link has expired or was already used. Ask for a new one.");
  if (r.role === "super_admin" && password.length < 12) throw new HttpError(400, "The owner password must be at least 12 characters.");
  if (r.totp_enabled) {
    const { verifyStepUp } = await import("./auth");
    if (!(await verifyStepUp(r.user_id, code))) throw new HttpError(400, "Enter the 6-digit code from your authenticator app.");
  }
  await tx(async (c) => {
    const used = await c.query("UPDATE password_resets SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id", [r.id]);
    if (!used.rowCount) throw new HttpError(400, "This reset link was already used.");
    await c.query("UPDATE users SET password_hash=$2 WHERE id=$1", [r.user_id, hashPassword(password)]);
    await c.query("DELETE FROM sessions WHERE user_id=$1", [r.user_id]);
  });
  await audit({ actorType: "user", actorId: r.user_id, userId: r.user_id, action: "auth.password_reset", ip });
  void import("./push").then(({ sendPush }) => sendPush(r.user_id, "security", "Your Merod password was changed", "Every device was signed out. Not you? Contact support right away.", "/login")).catch(() => {});
}
