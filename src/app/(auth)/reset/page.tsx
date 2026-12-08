"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api, useApi } from "@/lib/api";
import { Button, Input } from "@/components/ui";

/** Set a new password from a reset link (and the 2FA code when 2FA is on). */
function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const info = useApi<any>(token ? `/api/auth/reset?token=${encodeURIComponent(token)}` : null).data;
  const [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false), [done, setDone] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw !== pw2) return setError("The two passwords don't match.");
    setLoading(true); setError(null);
    try { await api("/api/auth/reset", { method: "POST", json: { token, password: pw, code: code || undefined } }); setDone(true); setTimeout(() => router.push("/login"), 1500); }
    catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }
  return (
    <div className="fade-up surface w-full max-w-sm rounded-2xl p-7">
      <h1 className="text-[26px] font-semibold tracking-tight">New <span className="serif-accent text-[30px] text-accent-2">password</span></h1>
      {!token || (info && !info.valid) ? (
        <div className="mt-4 space-y-3 text-sm text-muted"><p>This reset link has expired or was already used.</p><Link href="/forgot" className="text-accent-2 hover:underline">Get a new link</Link></div>
      ) : done ? (
        <p className="mt-4 text-sm text-up">Password changed. Taking you to sign in…</p>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-4">
          <Input label="New password (10+ characters)" type="password" autoComplete="new-password" required minLength={10} value={pw} onChange={(e) => setPw(e.target.value)} />
          <Input label="Type it again" type="password" autoComplete="new-password" required value={pw2} onChange={(e) => setPw2(e.target.value)} />
          {info?.needsCode && <Input label="Code from your authenticator app" inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />}
          {error && <p className="rounded-lg bg-down-soft px-3 py-2 text-sm text-down">{error}</p>}
          <Button type="submit" variant="primary" size="lg" className="w-full" loading={loading}>Set new password</Button>
          <p className="text-[11.5px] text-faint">This signs you out everywhere; sign in again with the new password.</p>
        </form>
      )}
    </div>
  );
}
export default function ResetPage() { return <Suspense><ResetForm /></Suspense>; }
