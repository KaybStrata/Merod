"use client";
import { useState } from "react";
import { Loader2, RefreshCw, X } from "lucide-react";
import { api } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

/** Revamp (Talk mode): apply your current settings to everything that's on (every AllSee, auto trading, Auton) and run it now. */
export function RevampAllButton({ className }: { className?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  async function go() {
    if (!confirm("Revamp everything that's on with your current settings and run it now?\n\n• Every AllSee tab that's on: Top list re-picked, loops re-sized, holdings checked against the new targets\n• Auto trading (if on): a round now\n• Auton (if on): its next round right away\n\nNothing is sold at a loss.")) return;
    setBusy(true);
    try { const r: any = await api("/api/revamp", { method: "POST" }); setReply(r.reply); toast("Revamped", "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <span className={cx("relative", className)}>
      <button onClick={go} disabled={busy} title="Revamp: apply your current settings to everything that's running and run it all again now"
        className="flex h-8 items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/10 px-2.5 text-[12.5px] font-semibold text-accent-2 transition hover:bg-accent/20 active:scale-[0.98] disabled:opacity-60">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}<span className="hidden sm:inline">{busy ? "Revamping…" : "Revamp"}</span>
      </button>
      {reply && (
        <div className="fade-up absolute right-0 top-full z-50 mt-1.5 w-[380px] max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-panel p-3 text-[12px] shadow-xl">
          <div className="mb-1 flex items-center gap-1.5 font-semibold"><RefreshCw className="size-3.5 text-accent-2" />Revamped
            <button onClick={() => setReply(null)} className="ml-auto rounded p-0.5 text-faint hover:text-text" aria-label="Close"><X className="size-3.5" /></button></div>
          <p className="whitespace-pre-line text-muted">{reply}</p>
        </div>
      )}
    </span>
  );
}

/** Revamp bots (Bots page: all running bots; a bot's page: just that one): re-check everything now with the current settings. */
export function RevampBotsButton({ botIds, label = "Revamp", onDone, className }: { botIds?: string[]; label?: string; onDone?: () => void; className?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  async function go() {
    const one = botIds?.length === 1;
    if (!confirm(`Revamp ${one ? "this bot" : "every running bot"} with ${one ? "its" : "their"} current settings?\n\n• ${one ? "It re-checks" : "Each re-checks"} everything right now (retry pauses cleared)\n• A finished loop starts again if the new settings allow more cycles\n• ${one ? "If it stopped on an error, it's started again" : "Bots stopped on an error are started again"}\n• Holdings keep their buy price and sell at the new targets\n\nNothing is sold just because of the revamp.`)) return;
    setBusy(true);
    try { const r: any = await api("/api/bots/revamp", { method: "POST", json: botIds?.length ? { botIds } : {} }); setReply(r.line); toast(r.bots ? "Revamped" : "No running bots to revamp", r.bots ? "up" : "neutral"); onDone?.(); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <span className={cx("relative inline-flex", className)}>
      <button onClick={go} disabled={busy} title="Revamp: re-check everything now with the current settings"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/10 px-3 text-[13px] font-semibold text-accent-2 transition hover:bg-accent/20 active:scale-[0.98] disabled:opacity-60">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}{busy ? "Revamping…" : label}
      </button>
      {reply && (
        <div className="fade-up absolute right-0 top-full z-50 mt-1.5 w-[360px] max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-panel p-3 text-[12px] shadow-xl">
          <div className="mb-1 flex items-center gap-1.5 font-semibold"><RefreshCw className="size-3.5 text-accent-2" />Revamped
            <button onClick={() => setReply(null)} className="ml-auto rounded p-0.5 text-faint hover:text-text" aria-label="Close"><X className="size-3.5" /></button></div>
          <p className="text-muted">{reply}</p>
        </div>
      )}
    </span>
  );
}
