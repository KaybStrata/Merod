"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { Button, Input } from "@/components/ui";

/** Forgot password: type your email, get a one-time reset link. */
export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [emailOn, setEmailOn] = useState(true);
  const [wait, setWait] = useState(0);
  const [resent, setResent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** Ask for a link; then a 60-second wait before the next one. */
  async function send() {
    const r: any = await api("/api/auth/forgot", { method: "POST", json: { email } });
    setEmailOn(!!r.emailConfigured);
    setWait(60);
    const t = setInterval(() => setWait((w) => { if (w <= 1) { clearInterval(t); return 0; } return w - 1; }), 1000);
  }
  async function resend() {
    setLoading(true); setError(null);
    try { await send(); setResent((n) => n + 1); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    try { await send(); setSent(true); }
    catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }
  return (
    <div className="fade-up surface w-full max-w-sm rounded-2xl p-7">
      <h1 className="text-[26px] font-semibold tracking-tight">Forgot <span className="serif-accent text-[30px] text-accent-2">password</span></h1>
      {sent ? (
        <div className="mt-4 space-y-3 text-sm text-muted">
          {emailOn ? (
            <>
              <p>If an account uses <b className="text-text">{email}</b>, a reset link is on its way{resent ? ` (sent again${resent > 1 ? ` ×${resent}` : ""})` : ""}. It works once, for 30 minutes; a new link replaces the old one.</p>
              <p className="text-[12px] text-faint">Nothing arrived? Check spam and Promotions, and make sure it&apos;s the email you signed up with.</p>
            </>
          ) : (
            <div className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">
              <p className="font-semibold">Email isn&apos;t set up on this Merod yet, so no email was sent.</p>
              <p className="mt-1 text-muted">If <b className="text-text">{email}</b> is the owner account, the reset link was written to the server log: Railway → web service → Logs, search “Password reset link”. To get links by email, add RESEND_API_KEY to the web service in Railway.</p>
            </div>
          )}
          {error && <p className="rounded-lg bg-down-soft px-3 py-2 text-sm text-down">{error}</p>}
          <Button type="button" variant="secondary" className="w-full" loading={loading} disabled={wait > 0} onClick={resend}>{wait > 0 ? `Resend link in ${wait}s` : "Resend link"}</Button>
          <button type="button" onClick={() => { setSent(false); setResent(0); }} className="block text-[12.5px] text-accent-2 hover:underline">Use a different email</button>
          <Link href="/login" className="inline-block text-accent-2 hover:underline">Back to sign in</Link>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">Enter your account email and we&apos;ll send a link to set a new password.</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <Input label="Email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            {error && <p className="rounded-lg bg-down-soft px-3 py-2 text-sm text-down">{error}</p>}
            <Button type="submit" variant="primary" size="lg" className="w-full" loading={loading}>Send reset link</Button>
          </form>
          <p className="mt-5 text-center text-sm text-muted"><Link href="/login" className="text-accent-2 hover:underline">Back to sign in</Link></p>
        </>
      )}
    </div>
  );
}
