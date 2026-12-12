"use client";
import { EditableName } from "@/components/EditableName";
import Link from "next/link";
import { useState } from "react";
import { Check, Plus, Users } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

/** Switch between sub-accounts of your login (like Netflix profiles). Each one is its own trader; all share your API keys. */
export function ProfileSwitcher({ onDone }: { onDone?: () => void }) {
  const toast = useToast();
  const { data, refresh } = useApi<any>("/api/profiles");
  const [busy, setBusy] = useState<string | null>(null);
  const list: any[] = data?.profiles ?? [];
  async function go(id: string) {
    setBusy(id);
    try { await api("/api/profiles/switch", { method: "POST", json: { id } }); onDone?.(); window.location.assign("/"); }
    catch (e: any) { toast(e.message, "down"); setBusy(null); }
  }
  async function add() {
    const name = prompt("Name the new sub-account (e.g. Swing trading, Kids, Long-term)");
    if (!name?.trim()) return;
    try { const r: any = await api("/api/profiles", { method: "POST", json: { name } }); await refresh(); toast(`Sub-account “${name.trim()}” made: own $100k paper account, same API keys.`, "up"); void go(r.id); }
    catch (e: any) { toast(e.message, "down"); }
  }
  return (
    <div className="border-b border-line py-1">
      <div className="flex items-center gap-1.5 px-4 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-faint"><Users className="size-3" />Accounts</div>
      {list.map((p) => (
        <div key={p.id} role="button" tabIndex={0} onClick={() => !p.current && !busy && go(p.id)} onKeyDown={(e) => { if (e.key === "Enter" && !p.current && !busy) go(p.id); }}
          className={cx("flex w-full cursor-pointer items-center gap-2 px-4 py-1.5 text-left text-sm hover:bg-panel-2", p.current && "font-semibold")}>
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold text-bg" style={{ background: p.color }}>{String(p.name).slice(0, 1).toUpperCase()}</span>
          <span className="flex min-w-0 flex-1 items-center"><EditableName kind="profile" id={p.id} name={p.name} maxLength={30} onSaved={() => refresh()} className="min-w-0" />{p.main && <span className="ml-1 shrink-0 text-[10px] font-normal text-faint">main</span>}</span>
          {busy === p.id ? <span className="text-[11px] text-faint">…</span> : p.current ? <Check className="size-3.5 text-up" /> : null}
        </div>
      ))}
      <button onClick={add} className="flex w-full items-center gap-2 px-4 py-1.5 text-left text-sm text-accent-2 hover:bg-panel-2"><Plus className="size-4" />Add sub-account</button>
      <Link href="/profiles" onClick={onDone} className="block px-4 py-1.5 text-[12px] text-muted hover:bg-panel-2 hover:text-text">Manage sub-accounts</Link>
    </div>
  );
}

/** The account card at the bottom of a sidebar: click it to switch sub-accounts (opens upward), or open Settings. */
export function AccountCard({ children, settingsHref = "/settings", className }: { children: React.ReactNode; settingsHref?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Switch sub-account" className={cx("flex w-full items-center gap-2.5 text-left", className)}>
        {children}
        <Users className="ml-auto size-3.5 shrink-0 text-faint" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute bottom-full left-0 z-50 mb-1.5 w-60 overflow-hidden rounded-xl border border-line bg-panel shadow-2xl">
            <ProfileSwitcher onDone={() => setOpen(false)} />
            <Link href={settingsHref} onClick={() => setOpen(false)} className="block px-4 py-2 text-sm hover:bg-panel-2">Settings</Link>
          </div>
        </>
      )}
    </div>
  );
}
