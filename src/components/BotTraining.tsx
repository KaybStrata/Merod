"use client";
import { useState } from "react";
import { GraduationCap, Loader2, X, ExternalLink } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";
import { ago } from "@/lib/format";
import { droppedLinks } from "@/components/shell/AdvisorPanel";

/** Bot page: every link this bot was trained on, and a box to train it with more (any number, any time — even while it runs). */
export function BotTraining({ botId }: { botId: string }) {
  const toast = useToast();
  const { data, refresh } = useApi<any>(`/api/bots/${botId}/train`);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const links: any[] = data?.links ?? [];
  async function train() {
    if (!text.trim()) return;
    setBusy(true); setResult(null);
    try {
      const r: any = await api(`/api/bots/${botId}/train`, { method: "POST", json: { text } });
      setResult([`Learned from ${r.learned.length} link${r.learned.length === 1 ? "" : "s"}${r.learned.length ? `: ${r.learned.map((x: any) => `“${x.title}” (${x.lessons} lessons)`).join(", ")}` : ""}.`, ...(r.failed ?? []), r.plan ?? ""].filter(Boolean).join("\n"));
      setText(""); refresh();
      toast("Bot trained", "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className="mt-3 max-w-[620px] rounded-lg border border-line bg-bg-2/40 p-3">
      <div className="flex items-center gap-1.5 text-[12px] font-semibold"><GraduationCap className="size-4 text-accent-2" />Trained on {links.length} link{links.length === 1 ? "" : "s"}</div>
      <p className="mt-0.5 text-[11px] text-muted">Paste or drop any number of YouTube videos, articles or websites. The bot learns from all of them together (newest wins where they disagree) — also while it's running.</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="https://youtube.com/…  https://…  (as many as you like)"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const l = droppedLinks(e); if (l) { e.preventDefault(); setText((t) => `${t}${t ? " " : ""}${l}`); } }}
        className="mt-1.5 w-full resize-y rounded-md border border-line bg-bg px-2 py-1.5 text-[12px] outline-none focus:border-accent/60" />
      <button onClick={train} disabled={busy || !text.trim()} className="mt-1 inline-flex items-center gap-1 rounded-md bg-grad px-2.5 py-1 text-[12px] font-semibold text-bg disabled:opacity-50">{busy ? <><Loader2 className="size-3.5 animate-spin" />Reading links…</> : "Train this bot"}</button>
      {result && <pre className="mt-2 whitespace-pre-wrap rounded-md border border-accent/30 bg-accent/5 p-2 font-sans text-[11.5px] leading-snug">{result}</pre>}
      {links.length > 0 && (
        <ul className="mt-2 max-h-[200px] space-y-1 overflow-y-auto">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-1.5 text-[11.5px]">
              <a href={l.source_url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline" title={l.source_url}>{l.title}</a>
              <ExternalLink className="size-3 shrink-0 text-faint" />
              <span className={cx("shrink-0 text-[10.5px]", l.lessons ? "text-up" : "text-faint")}>{l.lessons} lesson{l.lessons === 1 ? "" : "s"}</span>
              <span className="shrink-0 text-[10px] text-faint">{ago(l.created_at)}</span>
              <button onClick={async () => { await api(`/api/bots/${botId}/train?material=${l.id}`, { method: "DELETE" }).catch(() => {}); refresh(); }} className="shrink-0 text-faint hover:text-down" title="Stop using this link for this bot"><X className="size-3" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
