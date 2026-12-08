"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { Button, Input } from "@/components/ui";

/** Forgot password: type your email, get a one-time reset link. */
export default function ForgotPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(null);
    try { await api("/api/auth/forgot", { method: "POST", json: { email } }); setSent(true); }
    catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }
  return (
    <div className="fade-up surface w-full max-w-sm rounded-2xl p-7">
      <h1 className="text-[26px] font-semibold tracking-tight">Forgot <span className="serif-accent text-[30px] text-accent-2">password</span></h1>
      {sent ? (
        <div className="mt-4 space-y-3 text-sm text-muted">
          <p>If an account uses <b className="text-text">{email}</b>, a reset link is on its way. It works once, for 30 minutes.</p>
          <p className="text-[12px] text-faint">Nothing arrived? Check spam, or make sure it&apos;s the email you signed up with. The account owner can also find the link in Railway (web service → Logs) until email is set up.</p>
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
