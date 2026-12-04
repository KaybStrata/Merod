"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { GraduationCap, Paperclip, X, Loader2, Link2, ListChecks } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";
import { AdvisorPanel } from "@/components/shell/AdvisorPanel";

type Target = "everything" | "bots" | "auton" | "momo" | "skill" | "pick";
const TARGETS: { id: Target; label: string; hint: string }[] = [
  { id: "everything", label: "Everything", hint: "Every AI (Modo, ChatGPT, Claude, Tomo), all bots & AI bots, and Auton" },
  { id: "bots", label: "All bots & AIs", hint: "Every bot and AI bot gets the lessons and their numbers (stop-loss, take-profit, dip, $ per trade)" },
  { id: "pick", label: "Pick bots / AIs", hint: "Only the ones you tick below" },
  { id: "auton", label: "Auton", hint: "Auton takes the lessons as goals and focuses on the coins/stocks named" },
  { id: "momo", label: "Tips only", hint: "Tomo studies it and only gives you tips from it (nothing else changes)" },
  { id: "skill", label: "Make a skill", hint: "Turns the lessons into a skill (rules Merod enforces)" },
];

/**
 * Train: paste links from anywhere (YouTube especially) and drop files to teach Merod's trading — everything, all bots &
 * AIs, Auton, Tomo, a new skill, or just the bots / AIs you pick. The chatbot repeats back what it learned and what it saved
 * and changed, here and in your Talk conversation.
 */
export function TrainPanel() {
  const toast = useToast();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [target, setTarget] = useState<Target>("everything");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  // Summary (preview): what Merod learned (left) and exactly what Train will do (right). Nothing changes until Train.
  const [preview, setPreview] = useState<null | { learned: any[]; failed: string[]; actions: { title: string; lines: string[] }[] }>(null);
  const [readIds, setReadIds] = useState<string[]>([]);
  const [peeking, setPeeking] = useState(false);
  // Any change to the inputs makes the old summary out of date.
  useEffect(() => { setPreview(null); setReadIds([]); }, [text, files, target, picked]);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bots = useApi<{ items: { kind: "bot" | "agent"; id: string; name: string; status: string }[] }>(target === "pick" ? "/api/bots/bulk" : null).data?.items ?? [];
  const [find, setFind] = useState("");
  const shown = useMemo(() => bots.filter((b) => !find || b.name.toLowerCase().includes(find.toLowerCase())).slice(0, 200), [bots, find]);
  const linkCount = (text.match(/https?:\/\/\S+|(?:youtube\.com|youtu\.be)\/\S+/gi) ?? []).length;

  const add = (list: FileList | null) => { if (list?.length) setFiles((f) => [...f, ...Array.from(list)].slice(0, 10)); };
  const form = (mode?: "preview") => {
    const fd = new FormData();
    fd.set("text", text); fd.set("target", target);
    fd.set("targets", JSON.stringify(bots.filter((b) => picked.has(b.id)).map((b) => ({ kind: b.kind, id: b.id, name: b.name }))));
    if (mode) fd.set("mode", mode);
    // Files the Summary already read are reused (not uploaded twice).
    if (!mode && readIds.length) fd.set("materialIds", readIds.join(","));
    else for (const f of files) fd.append("files", f);
    return fd;
  };
  const ready = () => {
    if (!linkCount && !files.length) { toast("Paste a link (YouTube, article, post…) or add a file first", "down"); return false; }
    if (target === "pick" && !picked.size) { toast("Tick at least one bot or AI", "down"); return false; }
    return true;
  };
  async function summarize() {
    if (!ready()) return;
    setPeeking(true); setResult(null);
    try { const r: any = await api("/api/train", { method: "POST", body: form("preview") }); setPreview(r.preview); setReadIds(r.fileIds ?? []); }
    catch (e: any) { toast(e.message, "down"); } finally { setPeeking(false); }
  }
  async function train() {
    if (!ready()) return;
    setBusy(true); setResult(null);
    try {
      const fd = form();
      const conv = new URLSearchParams(window.location.search).get("c");
      if (conv) fd.set("conversationId", conv);
      const r: any = await api("/api/train", { method: "POST", body: fd });
      setResult(r.summary); setText(""); setFiles([]); setPreview(null); setReadIds([]);
      toast("Trained — the chatbot posted what it learned in your conversation", "up");
      try { window.dispatchEvent(new CustomEvent("merod-conv-reload", { detail: r.conversationId })); } catch { /* ignore */ }
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }

  return (
    <div className="h-full overflow-y-auto p-3 text-[12.5px]">
      <div className="flex items-center gap-2 text-[13.5px] font-semibold"><GraduationCap className="size-4 text-accent-2" /> Tomo · train &amp; advise</div>
      <p className="mt-0.5 text-[11.5px] text-muted">Give Tomo links from anywhere (YouTube videos, articles, X posts, strategy pages) or files (PDF, text, CSV, pictures). Tomo studies them, and what it learns goes live behind the scenes: your bots (new ones too), Auton and every AI use it, and Tomo turns it into tips below. Works free with Merod&apos;s own reader; Claude/ChatGPT read deeper when they have credits.</p>

      <div onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); const t = e.dataTransfer.getData("text"); if (t) setText((x) => `${x}${x ? "\n" : ""}${t}`); }}
        className={cx("mt-2 rounded-xl border bg-bg-2/60 p-2", drag ? "border-accent" : "border-line")}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder={"Paste links here (one or many), e.g.\nhttps://www.youtube.com/watch?v=…\nYou can add a note too: “focus on the stop-loss rules”"}
          className="w-full resize-y bg-transparent text-[12.5px] outline-none placeholder:text-faint" />
        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => fileRef.current?.click()} className="flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[11.5px] text-muted hover:text-text"><Paperclip className="size-3.5" /> Add files</button>
          <input ref={fileRef} type="file" multiple hidden accept=".pdf,.txt,.md,.csv,.json,.html,image/png,image/jpeg,image/webp,image/avif,image/heic,.avif,.heic,video/mp4,video/webm,video/quicktime" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          <span className="text-[11px] text-faint">{linkCount ? <><Link2 className="mr-0.5 inline size-3.5" />{linkCount} link{linkCount === 1 ? "" : "s"}</> : "or drag files and links here"}</span>
          {files.map((f, i) => (
            <span key={i} className="flex items-center gap-1 rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px]">📎 {f.name.slice(0, 28)}<button onClick={() => setFiles((x) => x.filter((_, k) => k !== i))} aria-label={`Remove ${f.name}`}><X className="size-3" /></button></span>
          ))}
        </div>
      </div>

      <div className="mt-2.5 text-[11px] font-semibold uppercase tracking-wide text-faint">What should learn from it?</div>
      <div className="mt-1 flex flex-wrap gap-1">
        {TARGETS.map((t) => (
          <button key={t.id} onClick={() => setTarget(t.id)} title={t.hint}
            className={cx("rounded-md border px-2 py-0.5 text-[11.5px]", target === t.id ? "border-accent/60 bg-accent-soft text-accent-2" : "border-line text-muted hover:text-text")}>{t.label}</button>
        ))}
      </div>
      <div className="mt-1 text-[11px] text-faint">{TARGETS.find((t) => t.id === target)!.hint}</div>

      {target === "pick" && (
        <div className="mt-2 rounded-lg border border-line p-2">
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a bot or AI…" className="mb-1.5 w-full rounded-md border border-line bg-bg px-2 py-1 text-[12px] outline-none focus:border-accent/60" />
          <div className="max-h-48 space-y-0.5 overflow-y-auto">
            {!bots.length && <div className="text-faint">Loading your bots…</div>}
            {shown.map((b) => (
              <label key={b.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-panel-2">
                <input type="checkbox" checked={picked.has(b.id)} onChange={() => setPicked((s) => { const n = new Set(s); n.has(b.id) ? n.delete(b.id) : n.add(b.id); return n; })} />
                <span className="min-w-0 flex-1 truncate">{b.name}</span><span className="text-[10.5px] text-faint">{b.kind === "agent" ? "AI" : "bot"} · {b.status}</span>
              </label>
            ))}
          </div>
          <div className="mt-1 text-[11px] text-faint">{picked.size} picked</div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={train} disabled={busy || peeking} className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-semibold text-bg disabled:opacity-60">
          {busy ? <><Loader2 className="size-3.5 animate-spin" /> Reading and training… (videos can take up to a minute)</> : <><GraduationCap className="size-3.5" /> Train{preview ? " (do it)" : ""}</>}
        </button>
        <button onClick={summarize} disabled={busy || peeking} title="Read the links and files and show what Merod learned and what Train will do, without changing anything"
          className="flex items-center gap-1.5 rounded-lg border border-accent/50 px-3 py-1.5 text-[12.5px] font-semibold text-accent-2 hover:bg-accent-soft disabled:opacity-60">
          {peeking ? <><Loader2 className="size-3.5 animate-spin" /> Reading…</> : <><ListChecks className="size-3.5" /> Summary</>}
        </button>
        <span className="text-[10.5px] text-faint">Summary previews it first — nothing changes until you press Train.</span>
      </div>

      {preview && (
        <div className="mt-3 rounded-xl border border-line bg-bg-2/40 p-2.5">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold">Summary <span className="font-normal text-faint">· nothing has changed yet</span></div>
          <div className="grid gap-2 md:grid-cols-2">
            <div className="min-w-0 rounded-lg border border-sky-500/30 bg-sky-500/5 p-2">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-sky-400">📚 What Merod learned</div>
              {!preview.learned.length && <div className="text-faint">Nothing could be read.</div>}
              {preview.learned.map((m) => (
                <div key={m.id} className="mb-2 last:mb-0">
                  <div className="font-medium">{m.title} <span className="text-[10.5px] font-normal text-faint">· {m.where}</span></div>
                  {m.summary && <div className="mt-0.5 text-[11.5px] text-muted">{m.summary}</div>}
                  {m.lessons.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px]">{m.lessons.map((l: string, i: number) => <li key={i}>{l}</li>)}</ul>}
                </div>
              ))}
              {preview.failed.length > 0 && <div className="mt-1 text-[11px] text-warn">{preview.failed.map((f) => <div key={f}>✗ {f}</div>)}</div>}
            </div>
            <div className="min-w-0 rounded-lg border border-accent/40 bg-accent-soft/20 p-2">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-accent-2">⚙️ What Train will do</div>
              {preview.actions.map((a) => (
                <div key={a.title} className="mb-2 last:mb-0">
                  <div className="font-medium">{a.title}</div>
                  <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-[11.5px] text-muted">{a.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {result && (
        <div className="mt-3 rounded-xl border border-accent/30 bg-accent-soft/30 p-2.5">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-accent-2">What Merod learned and will use</div>
          <div className="whitespace-pre-wrap text-[12px] leading-relaxed">{result}</div>
          <div className="mt-1.5 text-[10.5px] text-faint">Also posted in your Talk conversation. Lessons are saved to Teach Merod (Learning) where you can turn any of them off.</div>
        </div>
      )}

      <div className="mt-4 border-t border-line pt-3">
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">Tomo&apos;s tips (live)</div>
        <AdvisorPanel />
      </div>
    </div>
  );
}
