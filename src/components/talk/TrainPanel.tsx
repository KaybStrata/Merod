"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { GraduationCap, Paperclip, X, Loader2, Link2, ListChecks, Activity, Lightbulb, Library, Bot, Copy, ExternalLink, Brain, BarChart3, CheckCircle2, AlertTriangle, Target as TargetIcon, Gauge } from "lucide-react";
import { useRealtime } from "@/components/shell/context";
import { ModoPanel } from "@/components/shell/ModoPanel";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";
import { AdvisorPanel } from "@/components/shell/AdvisorPanel";

type Target = "everything" | "bots" | "auton" | "momo" | "skill" | "pick";
const TARGETS: { id: Target; label: string; hint: string }[] = [
  { id: "everything", label: "Everything", hint: "Every AI (Tomo, ChatGPT, Claude), all bots & AI bots, and Auton" },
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
type TomoTab = "train" | "activity" | "tips" | "learned" | "autopilot";
/** Tomo window: Train · Activity · Tips tabs, with a live activity bar on top showing what Tomo is doing right now. */
export function TrainPanel() {
  const [tab, setTab] = useState<TomoTab>(() => { try { const v = localStorage.getItem("merod-tomo-tab"); return v === "activity" || v === "tips" || v === "learned" || v === "autopilot" ? v : "train"; } catch { return "train"; } });
  const pick = (t: TomoTab) => { setTab(t); try { localStorage.setItem("merod-tomo-tab", t); } catch { /* ignore */ } };
  // "Learning" in the bottom-left bar opens this window on the Learned tab.
  useEffect(() => { const on = (e: any) => { if (e?.detail) setTab(e.detail as TomoTab); }; window.addEventListener("merod-tomo-tab", on); return () => window.removeEventListener("merod-tomo-tab", on); }, []);
  const feed = useTomoFeed();
  const latest = feed.items[0];
  const TABS: [TomoTab, string, any][] = [["train", "Train", GraduationCap], ["activity", "Activity", Activity], ["tips", "Tips", Lightbulb], ["learned", "Learned", Library], ["autopilot", "Autopilot", Bot]];
  return (
    <div className="flex h-full flex-col text-[12.5px]">
      <div className="flex items-center gap-1 border-b border-line px-2 pt-1.5">
        {TABS.map(([id, label, I]) => (
          <button key={id} onClick={() => pick(id)} className={cx("-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-[12px] font-semibold", tab === id ? "border-accent text-accent-2" : "border-transparent text-muted hover:text-text")}>
            <I className="size-3.5" />{label}
            {id === "activity" && feed.fresh > 0 && tab !== "activity" && <span className="rounded-full bg-accent px-1 text-[9.5px] leading-4 text-bg">{feed.fresh > 99 ? "99+" : feed.fresh}</span>}
          </button>
        ))}
      </div>
      {/* Live activity bar: the newest thing Tomo did. Click it for the full Activity tab. */}
      <button onClick={() => pick("activity")} title="What Tomo is doing right now. Click for all of Tomo's activity."
        className="flex items-center gap-2 border-b border-line bg-bg-2/60 px-3 py-1 text-left text-[11px] hover:bg-panel-2/60">
        <span className="size-1.5 shrink-0 rounded-full bg-up pulse-dot" />
        <span className="shrink-0 font-semibold text-accent-2">Tomo</span>
        <span className="min-w-0 flex-1 truncate text-muted">{latest ? latest.title : feed.loaded ? "Idle. Give it a link or file to study, and its learning and tips show up here live." : "Loading…"}</span>
        {latest && <span className="shrink-0 text-faint">{ago(latest.at)}</span>}
      </button>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "train" ? <TrainForm onLearned={() => pick("learned")} /> : tab === "activity" ? <TomoActivity feed={feed} /> : tab === "learned" ? <TomoLearned /> : tab === "autopilot" ? <div className="p-3"><ModoPanel active /></div> : <div className="p-3"><AdvisorPanel /></div>}
      </div>
    </div>
  );
}

type FeedItem = { id: string; at: string; kind: string; actor: string; title: string; body?: string; link?: string };
const ago = (t: string) => { const s = Math.max(0, (Date.now() - new Date(t).getTime()) / 1000); return s < 60 ? `${Math.round(s)}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
/** Tomo's own activity (reading, lessons learned, bots trained, tips), polled every 5 s and on live events. */
function useTomoFeed() {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [fresh, setFresh] = useState(0);
  const seen = useRef<Set<string>>(new Set());
  async function pull() {
    try {
      const r: any = await api("/api/live-stream?filter=tomo&limit=150&seconds=2592000");
      const list = (r.items ?? []) as FeedItem[];
      const add = loaded ? list.filter((i) => !seen.current.has(i.id)).length : 0;
      seen.current = new Set(list.map((i) => i.id));
      if (add) setFresh((n) => n + add);
      setItems(list); setLoaded(true);
    } catch { /* keep the last list */ }
  }
  useEffect(() => { pull(); const t = setInterval(() => { if (document.visibilityState === "visible") pull(); }, 5000); return () => clearInterval(t); }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  useRealtime((e) => { if (["advisor", "training", "update"].includes(e.type)) pull(); });
  return { items, loaded, fresh, clearFresh: () => setFresh(0) };
}
const TOMO_KIND: Record<string, [any, string]> = {
  thought: [Brain, "text-[#c9b6ff]"], analysis: [BarChart3, "text-up"], decision: [TargetIcon, "text-[#8fbcff]"],
  execution: [CheckCircle2, "text-up"], warning: [AlertTriangle, "text-warn"], state: [Gauge, "text-muted"],
};
function TomoActivity({ feed }: { feed: ReturnType<typeof useTomoFeed> }) {
  useEffect(() => { feed.clearFresh(); }, [feed.items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!feed.loaded) return <div className="p-6 text-center text-faint">Loading…</div>;
  if (!feed.items.length) return <div className="p-6 text-center text-faint">Nothing yet in the last 30 days. When Tomo reads a link or file, learns lessons, trains bots or gives a tip, it shows up here live.</div>;
  return (
    <ol>
      {feed.items.map((i) => {
        const [I, cls] = TOMO_KIND[i.kind] ?? TOMO_KIND.state;
        const row = (
          <div className="flex gap-2.5 border-b border-line/50 px-3 py-2 hover:bg-panel-2/50">
            <I className={cx("mt-0.5 size-4 shrink-0", cls)} />
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2 text-[10.5px] text-faint"><span className="truncate">{i.actor}</span><span className="shrink-0">{ago(i.at)}</span></div>
              <div className="text-[12.5px] leading-snug">{i.title}</div>
              {i.body && <div className="line-clamp-2 text-[11px] text-muted">{i.body}</div>}
            </div>
          </div>
        );
        return <li key={i.id}>{i.link ? <a href={i.link}>{row}</a> : row}</li>;
      })}
    </ol>
  );
}

function TrainForm({ onLearned }: { onLearned: () => void }) {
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
    <div className="p-3 text-[12.5px]">
      <div className="flex items-center gap-2 text-[13.5px] font-semibold"><GraduationCap className="size-4 text-accent-2" /> Tomo · train &amp; advise
        <button onClick={onLearned} title="Everything Tomo has learned: what each link teaches, who it was taught to, and what they'll do from now on"
          className="ml-auto flex items-center gap-1 rounded-lg border border-accent/40 px-2 py-0.5 text-[11.5px] font-semibold text-accent-2 hover:bg-accent/10"><Library className="size-3.5" />What Tomo learned</button></div>
      <p className="mt-0.5 text-[11.5px] text-muted">Give Tomo links from anywhere (YouTube videos, articles, X posts, strategy pages) or files (PDF, text, CSV, pictures). Tomo studies them, and what it learns goes live behind the scenes: your bots (new ones too), Auton and every AI use it, and Tomo turns it into tips (Tips tab) and trades with it on its own when Autopilot is on (Autopilot tab). Works free with Merod&apos;s own reader; Claude/ChatGPT read deeper when they have credits.</p>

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

    </div>
  );
}

/** Learned: Tomo's library of everything it studied — what each link teaches, to whom, and what happens from now on. */
function TomoLearned() {
  const toast = useToast();
  const { data, refresh } = useApi<any>("/api/tomo/library", { refreshMs: 15_000 });
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const items: any[] = (data?.items ?? []).filter((i: any) => !find || `${i.title} ${i.summary ?? ""} ${i.teaches.map((t: any) => t.rule).join(" ")}`.toLowerCase().includes(find.toLowerCase()));
  const share = (i: any) => {
    const text = [`📚 ${i.title}${i.url ? `\n${i.url}` : ""}`, i.summary ? `\nTeaches: ${i.summary}` : "", ...i.teaches.slice(0, 8).map((t: any) => `• ${t.rule}`),
      `\nTaught to: ${i.taughtTo.map((t: any) => t.label + (t.detail ? ` (${t.detail})` : "")).join("; ") || "nothing yet"}`, `\nFrom now on:`, ...i.forward.map((f: string) => `• ${f}`)].filter(Boolean).join("\n");
    navigator.clipboard?.writeText(text).then(() => toast("Copied: what this link teaches, to whom, and what happens next", "up"), () => toast("Couldn't copy", "down"));
  };
  async function toggle(i: any) {
    try { await api(`/api/learning/materials/${i.id}`, { method: "PATCH", json: { active: !i.active } }); await refresh(); toast(i.active ? "Switched off: nothing uses it now" : "Switched on: everything uses it again", "up"); }
    catch (e: any) { toast(e.message, "down"); }
  }
  if (!data) return <div className="p-6 text-center text-faint">Loading…</div>;
  return (
    <div className="p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-semibold">What Tomo learned</div>
        <span className="text-[11px] text-faint">{data.total} source{data.total === 1 ? "" : "s"} · {data.lessons} lessons · {data.inUse} in use</span>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search…" className="ml-auto w-36 rounded-md border border-line bg-bg-2 px-2 py-0.5 text-[11.5px] outline-none" />
      </div>
      {!items.length && <div className="mt-6 text-center text-faint">{find ? "Nothing matches." : "Nothing learned yet. Paste a link in the Train tab."}</div>}
      <div className="mt-2 space-y-2">
        {items.map((i) => {
          const isOpen = open === i.id;
          return (
            <div key={i.id} className={cx("rounded-xl border p-2.5", i.usable ? "border-line" : "border-line/60 opacity-80")}>
              <div className="flex items-start gap-2">
                <button onClick={() => setOpen(isOpen ? null : i.id)} className="min-w-0 flex-1 text-left">
                  <div className="truncate text-[12.5px] font-semibold">{i.title}</div>
                  <div className="text-[10.5px] text-faint">{i.kind === "youtube" ? "YouTube" : i.kind} · {i.by ?? "not read yet"} · {new Date(i.at).toLocaleDateString()} · {i.teaches.length} lesson{i.teaches.length === 1 ? "" : "s"}
                    <span className={cx("ml-1.5 rounded px-1", i.usable ? "bg-up/15 text-up" : i.active ? "bg-warn/15 text-warn" : "bg-panel-2 text-muted")}>{i.usable ? "in use" : !i.active ? "off" : i.status === "error" ? "couldn't read" : i.teaches.length ? i.status : "no rules"}</span></div>
                </button>
                {i.url && <a href={i.url} target="_blank" rel="noreferrer" title="Open the link" className="p-1 text-faint hover:text-text"><ExternalLink className="size-3.5" /></a>}
                <button onClick={() => share(i)} title="Copy what it teaches, who it was taught to and what happens next" className="p-1 text-faint hover:text-text"><Copy className="size-3.5" /></button>
                <button onClick={() => toggle(i)} className={cx("rounded-md border px-1.5 py-0.5 text-[10.5px]", i.active ? "border-up/40 text-up" : "border-line text-muted")}>{i.active ? "On" : "Off"}</button>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                <span className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Taught to</span>
                {i.taughtTo.length ? i.taughtTo.map((t: any) => <span key={t.label} title={t.detail} className="rounded-md bg-accent-soft px-1.5 text-[10.5px] text-accent-2">{t.label}</span>) : <span className="text-[10.5px] text-faint">nothing yet</span>}
              </div>
              <UseIn item={i} onChanged={refresh} />
              {!isOpen && i.forward[0] && <div className="mt-1 truncate text-[11px] text-muted">→ {i.forward[0]}</div>}
              {isOpen && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div className="rounded-lg border border-line p-2">
                    <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-faint">What it teaches</div>
                    {i.summary && <p className="mb-1 text-[11.5px] text-muted">{i.summary}</p>}
                    {i.teaches.length ? <ul className="space-y-0.5 text-[11.5px]">{i.teaches.map((t: any, k: number) => <li key={k}>• <b className="font-semibold">{t.title}</b>{t.title ? ": " : ""}{t.rule}</li>)}</ul> : <p className="text-[11px] text-faint">No rules found.</p>}
                  </div>
                  <div className="space-y-2">
                    <div className="rounded-lg border border-line p-2">
                      <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-faint">Taught to</div>
                      {i.taughtTo.length ? <ul className="space-y-0.5 text-[11.5px]">{i.taughtTo.map((t: any) => <li key={t.label}>• <b className="font-semibold">{t.label}</b>{t.detail ? <span className="text-muted">: {t.detail}</span> : null}</li>)}</ul> : <p className="text-[11px] text-faint">Nothing yet.</p>}
                    </div>
                    <div className="rounded-lg border border-up/30 bg-up/5 p-2">
                      <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-up">What they&apos;ll do from now on</div>
                      <ul className="space-y-0.5 text-[11.5px]">{i.forward.map((f: string, k: number) => <li key={k}>• {f}</li>)}</ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const USE_IN: [string, string, string][] = [
  ["bots", "Bots", "Every bot learns it: its numbers (stop-loss, take-profit, dip, $ per trade) change their settings, and new bots start out knowing it"],
  ["auton", "Auton", "Auton takes it as a goal and a lesson when it picks coins and opens bots"],
  ["skill", "Skill", "A skill is made from its rules, and Merod enforces them on every bot, AI and trade"],
  ["tomo", "Tomo's tips", "Tomo turns it into tips (Tips tab), with a “Do it” button when it has numbers"],
  ["ai", "Every AI", "Claude, ChatGPT, Tomo and Auton read it when they answer you and plan trades"],
];
/** "Use it in": switch one learned link/file on or off for each part of Merod. */
function UseIn({ item, onChanged }: { item: any; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  async function flip(target: string, on: boolean) {
    setBusy(target);
    try { const r: any = await api("/api/tomo/library/apply", { method: "POST", json: { id: item.id, target, on } }); toast(r.line, "up"); onChanged(); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-faint">Use it in</span>
      {USE_IN.map(([k, label, hint]) => {
        const on = !!item.useIn?.[k];
        return (
          <button key={k} onClick={() => flip(k, !on)} disabled={!!busy} title={`${hint}. Click to ${on ? "stop using it there" : "use it there"}.`}
            className={cx("inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px]", on ? "border-up/40 bg-up/10 text-up" : "border-line text-muted hover:border-accent/40 hover:text-text")}>
            {busy === k ? <Loader2 className="size-3 animate-spin" /> : <span className={cx("size-1.5 rounded-full", on ? "bg-up" : "bg-line-2")} />}{label}
          </button>
        );
      })}
    </div>
  );
}
