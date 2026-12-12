"use client";
import { useEffect, useRef, useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import Link from "next/link";
import { api } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

export type RenameKind =
  | "bot" | "agent" | "fleet" | "conversation" | "ewallet" | "strategy" | "builder_strategy" | "auto_strategy" | "auto_task" | "map"
  | "schedule" | "saved_prompt" | "shortcut" | "shortcut_folder" | "skill" | "session" | "watchlist" | "account" | "wallet" | "brokerage"
  | "competition" | "allsee" | "profile";

/**
 * A name you can edit in place: the name with a small pencil; click it (or double-click the name) to type a new one.
 * Enter or ✓ saves, Esc or ✕ cancels. Works for anything in Merod (POST /api/rename).
 */
export function EditableName({ kind, id, name, onSaved, className, inputClassName, maxLength = 80, placeholder, stop = true, href, nameClassName, onOpen }: {
  /** Show the name as a link to this page (the pencil still renames). */
  href?: string; nameClassName?: string; onOpen?: () => void;
  kind: RenameKind; id: string | number; name: string; onSaved?: (name: string) => void; className?: string; inputClassName?: string; maxLength?: number; placeholder?: string;
  /** Don't let the click open the row / link underneath (default on). */
  stop?: boolean;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(name);
  const [shown, setShown] = useState(name);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!editing) { setShown(name); setVal(name); } }, [name, editing]);
  useEffect(() => { if (editing) { ref.current?.focus(); ref.current?.select(); } }, [editing]);
  const halt = (e: React.SyntheticEvent) => { if (stop) { e.preventDefault(); e.stopPropagation(); } };
  async function save() {
    const v = val.replace(/\s+/g, " ").trim();
    if (!v || v === shown) { setEditing(false); setVal(shown); return; }
    setBusy(true);
    try {
      const r: any = await api("/api/rename", { method: "POST", json: { kind, id: String(id), name: v } });
      setShown(r.name); setEditing(false); onSaved?.(r.name); toast(`Renamed to “${r.name}”`, "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  if (editing) return (
    <span className={cx("inline-flex min-w-0 items-center gap-1", className)} onClick={halt} onMouseDown={(e) => stop && e.stopPropagation()}>
      <input ref={ref} value={val} maxLength={maxLength} placeholder={placeholder} disabled={busy}
        onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") save(); if (e.key === "Escape") { setEditing(false); setVal(shown); } }}
        onBlur={() => { if (!busy) save(); }}
        className={cx("min-w-[6rem] max-w-full rounded-md border border-accent/60 bg-bg px-1.5 py-0.5 text-inherit text-text outline-none", inputClassName)} aria-label="New name" />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { halt(e); save(); }} className="rounded p-0.5 text-up hover:bg-up/10" aria-label="Save name"><Check className="size-3.5" /></button>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={(e) => { halt(e); setEditing(false); setVal(shown); }} className="rounded p-0.5 text-faint hover:text-text" aria-label="Cancel"><X className="size-3.5" /></button>
    </span>
  );
  return (
    <span className={cx("group/name inline-flex min-w-0 items-center gap-1", className)}>
      {href ? <Link href={href} onClick={onOpen} className={cx("truncate", nameClassName)}>{shown}</Link>
        : <span className={cx("truncate", nameClassName)} onDoubleClick={(e) => { halt(e); setEditing(true); }} title="Double-click to rename">{shown}</span>}
      <button type="button" onClick={(e) => { halt(e); setEditing(true); }} title="Rename"
        className="shrink-0 rounded p-0.5 text-faint opacity-60 transition hover:text-accent-2 hover:opacity-100 group-hover/name:opacity-100 [@media(hover:none)]:opacity-80" aria-label={`Rename ${shown}`}>
        <Pencil className="size-3" />
      </button>
    </span>
  );
}
