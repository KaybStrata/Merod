"use client";
import { useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { usePageTitle } from "@/components/shell/context";
import { cx, useToast } from "@/components/ui";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Who's trading? Sub-accounts under your one Merod login: each its own trader (paper money, bots, AllSee, P&L), same API keys. */
export default function ProfilesPage() {
  usePageTitle({ section: "Account · Sub-accounts", title: "Who's trading?", accent: "trading" });
  const toast = useToast();
  const { data, refresh } = useApi<any>("/api/profiles");
  const [name, setName] = useState(""), [cash, setCash] = useState("100000"), [busy, setBusy] = useState<string | null>(null);
  const list: any[] = data?.profiles ?? [];
  const onSub = data && data.current !== data.home;
  async function go(id: string) {
    setBusy(id);
    try { await api("/api/profiles/switch", { method: "POST", json: { id } }); window.location.assign("/"); } catch (e: any) { toast(e.message, "down"); setBusy(null); }
  }
  async function create() {
    if (!name.trim()) return;
    setBusy("new");
    try { await api("/api/profiles", { method: "POST", json: { name, startingCash: Number(cash) || 0 } }); setName(""); await refresh(); toast("Sub-account made", "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  async function rename(p: any) {
    const n = prompt("Rename", p.name); if (!n?.trim()) return;
    try { await api("/api/profiles", { method: "PATCH", json: { id: p.id, name: n } }); refresh(); } catch (e: any) { toast(e.message, "down"); }
  }
  async function remove(p: any) {
    if (!confirm(`Remove “${p.name}”? Its bots and AllSee stop and it disappears from your list (its history is kept).`)) return;
    try { await api(`/api/profiles?id=${p.id}`, { method: "DELETE" }); refresh(); } catch (e: any) { toast(e.message, "down"); }
  }
  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
      <p className="text-[13px] text-muted">One login, several traders, like Netflix profiles. Each sub-account has its own paper money, bots, AllSee, Mimic, e-wallets and P&amp;L, so nothing mixes. They all use your main account&apos;s API keys (AI, Birdeye, brokers…) and your 2FA. Switch any time from the top-right menu.</p>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {list.map((p) => (
          <div key={p.id} className={cx("group relative flex flex-col items-center gap-2 rounded-2xl border p-4", p.current ? "border-accent/60 bg-accent/5" : "border-line bg-panel hover:border-accent/40")}>
            <button onClick={() => !p.current && go(p.id)} disabled={!!busy} className="flex flex-col items-center gap-2">
              <span className="flex size-20 items-center justify-center rounded-2xl text-[30px] font-bold text-bg" style={{ background: p.color }}>{String(p.name).slice(0, 1).toUpperCase()}</span>
              <span className="text-[14px] font-semibold">{p.name}</span>
            </button>
            <span className="text-[11px] text-faint">{p.main ? "Main account" : "Sub-account"} · {usd(p.cash)} paper</span>
            {p.current ? <span className="text-[11px] font-semibold text-up">Using now</span> : <button onClick={() => go(p.id)} disabled={!!busy} className="rounded-md bg-grad px-2.5 py-1 text-[11.5px] font-semibold text-bg">{busy === p.id ? "Switching…" : "Switch"}</button>}
            {!onSub && (
              <div className="absolute right-2 top-2 flex gap-1 opacity-0 group-hover:opacity-100">
                <button onClick={() => rename(p)} className="rounded p-1 text-faint hover:text-text" aria-label={`Rename ${p.name}`}><Pencil className="size-3.5" /></button>
                {!p.main && <button onClick={() => remove(p)} className="rounded p-1 text-faint hover:text-down" aria-label={`Remove ${p.name}`}><Trash2 className="size-3.5" /></button>}
              </div>
            )}
          </div>
        ))}
        {!onSub && (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line p-4">
            <span className="flex size-20 items-center justify-center rounded-2xl border border-line text-muted"><Plus className="size-8" /></span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" maxLength={30} className="w-full rounded-md border border-line bg-bg px-2 py-1 text-center text-[12.5px] outline-none focus:border-accent/60" />
            <label className="flex w-full items-center gap-1 text-[11px] text-muted">Paper $<input value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" className="min-w-0 flex-1 rounded-md border border-line bg-bg px-1.5 py-0.5 text-[12px]" /></label>
            <button onClick={create} disabled={busy === "new" || !name.trim()} className="w-full rounded-md bg-grad px-2 py-1 text-[12px] font-semibold text-bg disabled:opacity-50">{busy === "new" ? "Making…" : "Add sub-account"}</button>
          </div>
        )}
      </div>
      {onSub && <p className="text-[12px] text-faint">Switch back to your main account to add, rename or remove sub-accounts.</p>}
    </div>
  );
}
