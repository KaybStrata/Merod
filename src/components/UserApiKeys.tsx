"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { KeyRound, ExternalLink, CheckCircle2, XCircle, Trash2, ShieldCheck, ChevronDown, ChevronRight, ArrowRight } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { ago } from "@/lib/format";
import { Badge, Button, Card, Empty, Pills, Skeleton, cx, useToast } from "@/components/ui";
import { MoneyBadge, MoneyBanner, moneyKind } from "@/components/MoneyBadge";
import { LiveReadiness } from "@/components/LiveReadiness";

const CATEGORY: Record<string, string> = {
  market_data: "Market data", blockchain_infra: "Blockchain infrastructure", wallet: "Wallets", crypto_execution: "On-chain swaps", crypto_exchange: "Crypto exchange", ai: "AI", stock_execution: "Brokerage",
};

const TRADING = new Set(["stock_execution", "crypto_execution", "crypto_exchange"]);

/** "Bring your own key": users paste their own API keys; encrypted per user and used only for their own requests. */
export function UserApiKeys({ categories, providers, sections, title = "My API keys", intro, onChange }: { categories?: string[]; providers?: string[]; sections?: string[]; title?: string; intro?: ReactNode; onChange?: () => void } = {}) {
  const { data: raw, loading, refresh } = useApi<{ providers: any[]; keys: any[] }>("/api/me/keys");
  const data = raw && (categories || providers || sections) ? { ...raw, providers: raw.providers.filter((p) => (!categories || categories.includes(p.category)) && (!providers || providers.includes(p.id)) && (!sections || sections.includes(p.directory?.section))) } : raw;
  return (
    <Card title={title} icon={<KeyRound className="size-4 text-accent-2" />}>
      {intro}
      <p className="mb-4 flex gap-2 rounded-xl border border-line bg-bg-2/60 px-3 py-2.5 text-xs text-muted">
        <ShieldCheck className="mt-px size-4 shrink-0 text-up" />
        <span>Your keys are encrypted and used only for your own requests. Personal brokerage keys trade only your own account. Merod never shows a saved key again. You can replace or remove it at any time.</span>
      </p>
      {loading && !data ? <Skeleton className="h-40" /> : !data?.providers.length ? <Empty title="No providers accept personal keys yet" /> : (
        <div className="space-y-2">
          {data.providers.map((p) => <ProviderKeys key={p.id} p={p} keys={data.keys.filter((k) => k.provider_id === p.id)} onChange={() => { refresh(); onChange?.(); }} />)}
        </div>
      )}
    </Card>
  );
}

function ProviderKeys({ p, keys, onChange }: { p: any; keys: any[]; onChange: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // Open on the environment the user already saved keys for, so "Test my keys" is ready to press.
  const [env, setEnv] = useState<string>(keys[0]?.environment ?? (p.environments.includes("sandbox") && p.userKeys === "personal_account" ? "sandbox" : p.environments[p.environments.length - 1]));
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);
  const envKeys = keys.filter((k) => k.environment === env);
  const status: string | null = envKeys[0]?.status ?? null;
  const anyConnected = keys.some((k) => k.status === "connected");

  async function save() {
    const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
    if (!Object.keys(filled).length) return toast("Paste at least one key", "down");
    setBusy("save");
    try { await api("/api/me/keys", { method: "POST", json: { providerId: p.id, environment: env, values: filled } }); setValues({}); setResult(null); toast("Saved and encrypted — now test it", "up"); onChange(); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  async function test() {
    setBusy("test");
    try { const r = await api("/api/me/keys/test", { method: "POST", json: { providerId: p.id, environment: env } }); setResult(r.result); onChange(); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  async function remove() {
    if (!confirm(`Remove your ${p.name} ${env} keys?`)) return;
    setBusy("rm");
    try { await api("/api/me/keys", { method: "DELETE", json: { providerId: p.id, environment: env } }); setResult(null); toast("Keys removed"); onChange(); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }

  return (
    <div className="rounded-xl border border-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-panel-2/50">
        {open ? <ChevronDown className="size-4 text-muted" /> : <ChevronRight className="size-4 text-muted" />}
        {/* Stays as long as a saved key last tested OK (stored on the server, so it survives reloads and sign-ins). */}
        <span className="flex size-5 shrink-0 items-center justify-center" title={anyConnected ? "Connected: your key tested OK" : "Not connected yet"}>
          {anyConnected ? <CheckCircle2 className="size-5 text-up drop-shadow-[0_0_6px_rgba(34,197,94,.55)]" /> : <span className="size-3.5 rounded-full border border-line" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="font-medium">{p.name}</span> <span className="text-xs text-faint">{CATEGORY[p.category] ?? p.category}{p.userKeys === "personal_account" && " · your own account"}</span>
          {p.directory?.coverage && <span className="block truncate text-[11px] text-faint">{p.directory.coverage}</span>}
        </span>
        {p.directory?.access && <Badge className="hidden sm:inline-flex" title="Access type from the Merod API directory">{p.directory.access}</Badge>}
        {p.routing === false && TRADING.has(p.category) && <Badge tone="warn" title={`Merod saves and checks your ${p.name} keys, but placing orders through ${p.name} isn't built yet.`}>keys only</Badge>}
        {/* Which money each saved key touches: paper (sandbox) or real (live); data keys can't move money. */}
        {TRADING.has(p.category)
          ? [...new Set(keys.map((k) => k.environment))].map((e) => <MoneyBadge key={e} kind={moneyKind(p.category, e)} className="hidden sm:inline-flex" />)
          : keys.length > 0 && <MoneyBadge kind="data" short className="hidden sm:inline-flex" />}
        {keys.length > 0 && <Badge tone={anyConnected ? "up" : keys.some((k) => k.status === "error") ? "down" : "accent"}>{anyConnected ? "Connected" : keys.some((k) => k.status === "error") ? "Error" : "Saved · untested"}</Badge>}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {p.environments.length > 1
              ? <Pills size="sm" value={env} onChange={(v) => { setEnv(v); setResult(null); }} options={p.environments.map((e: string) => ({ value: e, label: TRADING.has(p.category) ? (e === "sandbox" ? "🧪 Paper / sandbox" : "💵 Real money (live)") : e === "sandbox" ? "Sandbox" : "Production" }))} />
              : <MoneyBadge kind={moneyKind(p.category, env)} />}
            <span className="flex gap-3 text-xs">
              <a href={p.signupUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-2 hover:underline">Get a key <ExternalLink className="size-3" /></a>
              <a href={p.docsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent-2 hover:underline">Docs <ExternalLink className="size-3" /></a>
            </span>
          </div>
          <MoneyBanner kind={moneyKind(p.category, env)} provider={p.name} />
          {moneyKind(p.category, env) === "real" && p.userKeys === "personal_account" && <LiveReadiness p={p} keys={keys} onTest={test} testing={busy === "test"} />}
          {p.credentials.map((c: any) => {
            const saved = envKeys.find((k) => k.name === c.name);
            return (
              <label key={c.name} className="block">
                <span className="mb-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <code className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-text">{c.name}</code>{c.label}
                  {!c.required && <Badge>optional</Badge>}
                  {saved && <Badge tone="up">saved{saved.last4 ? ` ··${saved.last4}` : ""}</Badge>}
                </span>
                <input type={c.secret ? "password" : "text"} autoComplete="off" spellCheck={false} value={values[c.name] ?? ""}
                  onChange={(e) => setValues({ ...values, [c.name]: e.target.value })} placeholder={saved ? "•••••••• (paste to replace)" : "Paste key"}
                  className="h-10 w-full rounded-xl border border-line bg-bg-2 px-3 font-mono text-sm outline-none placeholder:font-sans placeholder:text-faint focus:border-accent" />
                {c.help && <span className="mt-1 block text-[11px] text-faint">{c.help}</span>}
              </label>
            );
          })}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" loading={busy === "save"} onClick={save}>Save</Button>
            <Button size="sm" loading={busy === "test"} disabled={!envKeys.length} onClick={test}>Test my keys</Button>
            {envKeys.length > 0 && <Button size="sm" variant="ghost" className="text-down" loading={busy === "rm"} onClick={remove}><Trash2 className="size-3.5" /> Remove</Button>}
            {envKeys[0]?.tested_at && <span className="text-[11px] text-faint">Last tested {ago(envKeys[0].tested_at)}</span>}
          </div>
          {(result || (status === "error" && envKeys[0]?.last_error)) && (
            <p className={cx("flex gap-2 rounded-lg px-3 py-2 text-xs", (result?.ok ?? status === "connected") ? "bg-up-soft text-up" : result?.unverified ? "bg-accent-soft text-accent-2" : "bg-down-soft text-down")}>
              {(result?.ok ?? false) || result?.unverified ? <CheckCircle2 className="mt-px size-3.5 shrink-0" /> : <XCircle className="mt-px size-3.5 shrink-0" />}
              {result?.message ?? envKeys[0]?.last_error}
            </p>
          )}
          {p.routing === false && TRADING.has(p.category) && (
            <p className="text-[11px] text-faint">Orders can&apos;t be sent through {p.name} from Merod yet. Your keys are stored safely and ready for when that connection is built.</p>
          )}
          {p.userKeys === "personal_account" && p.routing !== false && (result?.ok || status === "connected") && (
            <Link href="/wallet" className="inline-flex items-center gap-1 text-xs text-accent-2 hover:underline">Create a trading account from these keys in Wallet & Funding <ArrowRight className="size-3" /></Link>
          )}
        </div>
      )}
    </div>
  );
}
