"use client";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AiNote } from "@/components/talk/AiNote";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { useRealtime, useShell, usePageTitle, TALK_FLAG } from "@/components/shell/context";
import { Digest, type DigestT } from "@/components/talk/Digest";
import { TalkThread } from "@/components/talk/TalkThread";
import { TalkComposer } from "@/components/talk/TalkComposer";
import { knownWidgets } from "@/components/talk/widgets/Widgets";
import { TradingWallets } from "@/components/TradingWallets";
import { Wallet } from "lucide-react";
import { cx } from "@/components/ui";

export default function TalkPage() {
  return <Suspense fallback={null}><Talk /></Suspense>;
}

/** Talk mode: a calm full-screen conversation. Same prompt API, same plans, same engine and risk checks as Classic. */
function Talk() {
  const { talk } = useShell();
  const router = useRouter();
  const sp = useSearchParams();
  const c = sp.get("c");
  const fresh = sp.get("new");
  const [convId, setConvId] = useState<string | null>(c);
  const [title, setTitle] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [showWallets, setShowWallets] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [digest, setDigest] = useState<DigestT | null>(null);
  // Paper or real money for trades and bots from Talk prompts (remembered in this browser).
  const [book, setBookState] = useState<"paper" | "live">("paper");
  useEffect(() => { try { if (localStorage.getItem("merod-talk-book") === "live") setBookState("live"); } catch { /* ignore */ } }, []);
  const setBook = (b: "paper" | "live") => { setBookState(b); try { localStorage.setItem("merod-talk-book", b); } catch { /* ignore */ } };
  // Talk switch: bots, agents and trades post what they do into this conversation (remembered in this browser).
  const [narrate, setNarrateState] = useState(false);
  useEffect(() => { try { setNarrateState(localStorage.getItem("merod-talk-narrate") === "1"); } catch { /* ignore */ } }, []);
  // What Talk announces: everything happening in Merod (default) or only what this tab started.
  const [narrScope, setNarrScopeState] = useState<"all" | "tab">("all");
  useEffect(() => { try { if (localStorage.getItem("merod-talk-narrate-scope") === "tab") setNarrScopeState("tab"); } catch { /* ignore */ } }, []);
  const sysNote = (content: string) => setMessages((m) => [...m, { id: `n-sys-${Date.now()}`, role: "assistant", narration: true, content }]);
  const setNarrScope = (v: "all" | "tab") => { setNarrScopeState(v); try { localStorage.setItem("merod-talk-narrate-scope", v); } catch { /* ignore */ }
    if (narrate) sysNote(v === "all" ? "📣 Talk now announces everything happening across Merod." : "📣 Talk now announces only what this tab started."); };
  const setNarrate = (on: boolean) => { setNarrateState(on); try { localStorage.setItem("merod-talk-narrate", on ? "1" : "0"); } catch { /* ignore */ }
    sysNote(on ? (narrScope === "all"
      ? "📣 Talk is on: I'll announce everything happening across Merod as it happens — trades from every bot, AI bot, Auton, auto trading, Tomo, Mimic, signals and you; warnings; Tomo's tips; alerts; e-wallet deposits; schedules; Map runs; lessons learned; deposits and withdrawals; switches and settings. Busy bursts are grouped, and every 15 minutes I'll post a short recap."
      : "📣 Talk is on for this tab: the trades, bots, agents and Auton started from this tab will tell you here what they do, as it happens.")
      : "Talk is off. Everything is still in Activity and the Summary panel."); };
  const narrSince = useRef(0);
  const narrKey = useRef<string>("");
  useEffect(() => {
    if (!narrate || (narrScope === "tab" && !convId)) return;
    let live = true;
    narrSince.current = Date.now();
    const key = `${narrScope}:${convId ?? ""}`;
    narrKey.current = key;
    const speak = (lines: string[]) => {
      if (!lines.length || !talk?.talkPrefs.voice || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      for (const l of lines.slice(-2)) window.speechSynthesis.speak(new SpeechSynthesisUtterance(l.replace(/\$/g, " dollars ").slice(0, 200)));
    };
    const post = (msgs: { id: string; content: string; at?: string; pnl?: number; pnlPct?: number }[]) => {
      if (!msgs.length) return;
      setMessages((m) => {
        const seen = new Set(m.map((x: any) => x.id));
        const add = msgs.filter((x) => !seen.has(x.id)).map((x) => ({ id: x.id, role: "assistant", narration: true, created_at: x.at, content: x.content, pnl: x.pnl, pnlPct: x.pnlPct }));
        speak(add.map((a) => a.content));
        return add.length ? [...m, ...add] : m;
      });
    };
    const pull = async () => {
      try {
        const since = narrSince.current - 1000;
        const [r, ann]: any[] = await Promise.all([
          api(`/api/live-stream?since=${since}${narrScope === "tab" && convId ? `&conv=${convId}` : ""}`),
          narrScope === "all" ? api(`/api/announcements?since=${since}`).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
        ]);
        if (!live || narrKey.current !== key) return;
        narrSince.current = Math.max(r.now ?? Date.now(), ann.now ?? 0);
        const items = (r.items ?? []).filter((i: any) => ["execution", "decision", "warning", "state"].includes(i.kind) && i.source !== "merod").reverse();
        const line = (i: any) => `${i.coin?.symbol ? `${i.coin.symbol} · ` : ""}${i.actor}: ${i.title}`;
        const out: { id: string; content: string; at?: string; pnl?: number; pnlPct?: number }[] = [];
        const trades = items.filter((i: any) => i.kind === "execution");
        const rest = items.filter((i: any) => i.kind !== "execution");
        // A busy burst becomes one grouped message instead of flooding the chat.
        if (trades.length > 6) {
          const buys = trades.filter((t: any) => t.side === "buy").length, sells = trades.filter((t: any) => t.side === "sell").length;
          const pnl = trades.reduce((x: number, t: any) => x + (t.pnl ?? 0), 0);
          const who = new Map<string, number>();
          for (const t of trades) who.set(t.source, (who.get(t.source) ?? 0) + 1);
          const W: Record<string, string> = { bot: "bots", agent: "AI bots", auton: "Auton", auto: "auto", modo: "Tomo", copy: "Mimic", order: "orders" };
          out.push({ id: `n-burst-${trades[0].id}-${trades.length}`, at: trades[trades.length - 1].at,
            content: `📊 ${trades.length} trades just now — ${buys} buys, ${sells} sells (${[...who.entries()].map(([k, n]) => `${W[k] ?? k} ${n}`).join(", ")}). Latest: ${trades.slice(-3).map(line).join(" | ")}`, pnl: pnl || undefined});
        } else for (const t of trades) out.push({ id: `n-${t.id}`, at: t.at, content: line(t), pnl: t.pnl ?? undefined, pnlPct: t.pnlPct ?? undefined });
        // Warnings / decisions: the same message only once per burst.
        const distinct = [...new Map(rest.map((i: any) => [String(i.title).replace(/\d+/g, "#"), i])).values()].slice(-5) as any[];
        for (const i of distinct) out.push({ id: `n-${i.id}`, at: i.at, content: `${i.kind === "warning" ? "⚠️ " : ""}${line(i)}`, pnl: i.pnl ?? undefined, pnlPct: i.pnlPct ?? undefined });
        for (const a of (ann.items ?? []).slice(-8)) out.push({ id: `n-a-${a.id}`, at: a.at, content: `${a.icon} ${a.text}` });
        post(out);
      } catch { /* try again */ }
    };
    // Every 15 minutes: a short recap of everything (money, trades, bots, switches, needs attention).
    const recap = async () => {
      try {
        const r: any = await api("/api/summary?minutes=15");
        if (!live || narrKey.current !== key) return;
        const keep = String(r.text ?? "").split("\n").filter((l: string) => /^(💰|🔁|🤖|⚙️|⚠️)|^• (Real profit|.*filled|\d+ running|Latest|ON|off|Your|Bot trading|.*waiting|.*rejected)/.test(l.trim())).slice(0, 10);
        if (keep.length) post([{ id: `n-recap-${Math.floor(Date.now() / 900_000)}`, content: `📣 15-minute update\n${keep.join("\n")}` }]);
      } catch { /* skip */ }
    };
    const t = setInterval(pull, 5000);
    const t2 = narrScope === "all" ? setInterval(recap, 15 * 60_000) : null;
    return () => { live = false; clearInterval(t); if (t2) clearInterval(t2); };
  }, [narrate, convId, narrScope]); // eslint-disable-line react-hooks/exhaustive-deps
  // Which AI answers Talk prompts (remembered in this browser). Tomo = built-in rules, no key needed.
  const [ai, setAiState] = useState<"merod" | "openai" | "anthropic" | "auton" | "all">("merod");
  useEffect(() => { try { const v = localStorage.getItem("merod-talk-ai"); if (v === "openai" || v === "anthropic" || v === "merod" || v === "auton" || v === "all") setAiState(v); } catch { /* ignore */ } }, []);
  const setAi = (v: "merod" | "openai" | "anthropic" | "auton" | "all") => { setAiState(v); try { localStorage.setItem("merod-talk-ai", v); } catch { /* ignore */ } };
  const held = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  // Only follow new messages when you're already at the bottom (or just sent one); reading older messages is never interrupted.
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [unseen, setUnseen] = useState(0);
  const toBottom = (smooth = true) => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" }); stick.current = true; setUnseen(0); };
  const onScroll = () => { const el = scroller.current; if (!el) return; const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120; stick.current = near; if (near) setUnseen(0); };
  usePageTitle({ title: title ?? (convId ? "Conversation" : "New conversation"), section: new Date().toLocaleDateString([], { weekday: "long" }) }, [title, convId]);

  const loadConversation = useCallback(async (id: string) => {
    const r: any = await api(`/api/ai/conversations?c=${id}`);
    setMessages(r.messages ?? []);
    held.current = id;
  }, []);
  // The Train tab posts its read-back into a conversation: show it right away.
  useEffect(() => {
    const on = (e: Event) => { const id = (e as CustomEvent).detail as string; if (!id) return; if (held.current === id) loadConversation(id).catch(() => {}); else router.push(`/talk?c=${id}`); };
    window.addEventListener("merod-conv-reload", on);
    return () => window.removeEventListener("merod-conv-reload", on);
  }, [loadConversation, router]);
  // URL → conversation (skip the reload when we already hold it, e.g. right after sending the first message).
  useEffect(() => {
    if (c) { setConvId(c); if (held.current !== c) loadConversation(c).catch(() => setMessages([])); }
    else { setConvId(null); setMessages([]); setTitle(null); held.current = null; }
  }, [c, fresh, loadConversation]);
  useEffect(() => {
    if (!convId) return;
    api<any>("/api/ai/conversations").then((r) => setTitle(r.conversations?.find((x: any) => x.id === convId)?.title ?? null)).catch(() => {});
  }, [convId]);
  // "While you were away" digest: fetched once per visit (it marks events as seen).
  const wantDigest = talk ? talk.talkPrefs.digest !== false : true;
  useEffect(() => { if (wantDigest && !digest) api<DigestT>("/api/talk/digest").then(setDigest).catch(() => {}); }, [wantDigest]); // eslint-disable-line react-hooks/exhaustive-deps
  const seenLen = useRef(0);
  useEffect(() => { stick.current = true; setUnseen(0); }, [convId]); // a different conversation opens at its latest message
  useEffect(() => {
    const added = messages.length - seenLen.current; seenLen.current = messages.length;
    const mine = messages[messages.length - 1]?.role === "user" && added > 0;
    if (stick.current || mine) toBottom(added < 5);
    else if (added > 0) setUnseen((n) => n + added);
  }, [messages.length, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live updates: fills / agent / alert events refresh the conversation so plan statuses and widgets stay current.
  const kick = useRef(0);
  useRealtime((e) => {
    if (!["fill", "order", "agent", "alert", "notification", "auto"].includes(e.type) || Date.now() - kick.current < 1500) return;
    kick.current = Date.now();
    if (convId) loadConversation(convId).catch(() => {});
  });

  async function send(text: string, attachmentIds?: string[]) {
    setBusy(true); setNote(null);
    setMessages((m) => [...m, { id: `u${Date.now()}`, role: "user", content: `${text}${attachmentIds?.length ? `${text ? "\n" : ""}📎 ${attachmentIds.length} file${attachmentIds.length > 1 ? "s" : ""} attached` : ""}` }]);
    try {
      const r: any = await api("/api/ai/prompt", { method: "POST", json: { text, conversationId: convId, book, provider: ai, attachmentIds, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      const replies = Array.isArray(r.messages) && r.messages.length ? r.messages : [r.message];
      setMessages((m) => [...m, ...replies]);
      setNote(r.fallbackReason ?? null);
      if (r.conversationId && r.conversationId !== convId) {
        held.current = r.conversationId; setConvId(r.conversationId); setTitle((text || "Attached files").slice(0, 60));
        router.replace(`/talk?c=${r.conversationId}`);
      }
      window.dispatchEvent(new Event("merod-talk-refresh"));
    } catch (e: any) {
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: e.message, status: "error" }]);
    } finally { setBusy(false); }
  }

  const suggestions = useMemo(() => {
    const lastMerod = [...messages].reverse().find((m) => m.role === "assistant");
    const chart = knownWidgets(lastMerod?.plan?.widgets).find((w) => w.kind === "chart") as any;
    const sym = chart?.symbol;
    const base = ["How is my portfolio doing?", "How are my agents doing?"];
    if (sym) return [`Buy $100 of ${sym}`, `Alert me if ${sym} drops 5%`, `Why is ${sym} moving?`, ...base];
    if (!messages.length) return ["How is my portfolio doing?", "Buy $500 of SOL", "Alert me if BTC drops 5%", "Create 3 agents that trade Solana meme coins"];
    return [...base, "Show my open orders", "Pause all my bots"];
  }, [messages]);

  if (!TALK_FLAG) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted">
        <div>Talk mode isn&apos;t switched on for this deployment. <Link href="/" className="text-accent-2 underline">Back to Merod</Link></div>
      </div>
    );
  }
  const allowed = talk?.talkPrefs.widgets;
  return (
    <div className="relative flex h-full flex-col">
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[860px] space-y-6 px-4 pb-6 pt-6 sm:px-6">
          {!convId && digest && <Digest d={digest} />}
          {!convId && !digest && wantDigest && <div className="h-40 animate-pulse rounded-2xl bg-panel/40" />}
          {!convId && !wantDigest && !messages.length && (
            <div className="pt-16 text-center"><h2 className="text-[24px] font-semibold">What should Merod <span className="serif-accent text-accent-2">do</span>?</h2><p className="mt-1 text-sm text-muted">Ask, approve and monitor, all in one conversation.</p></div>
          )}
          {!convId && !messages.length && <TradingWallets scope="talk" title="Which wallet pays for buys from Talk" />}
          <TalkThread messages={messages} onSend={send} onDone={() => convId && loadConversation(convId)} allowed={allowed} />
          {busy && <div className="flex items-center gap-2 pl-12 text-[13px] text-muted"><span className="size-1.5 animate-pulse rounded-full bg-accent-2" /> Merod is thinking…</div>}
          <AiNote note={note} className="pl-12 text-[11.5px] text-faint" />
          <div ref={bottom} />
        </div>
      </div>
      {unseen > 0 && (
        <div className="pointer-events-none relative z-10 -mt-12 mb-2 flex justify-center">
          <button onClick={() => toBottom()} className="pointer-events-auto rounded-full border border-line bg-panel px-3 py-1.5 text-[12px] font-semibold text-accent-2 shadow-lg hover:bg-panel-2">
            {unseen} new message{unseen === 1 ? "" : "s"} ↓
          </button>
        </div>
      )}
      <div className="shrink-0 px-4 pb-4 pt-2 sm:px-6">
        <div className="mx-auto w-full max-w-[860px]">
          <div className="mb-1.5 flex justify-end">
            <button onClick={() => setShowWallets((v) => !v)} aria-expanded={showWallets} title="Which e-wallet pays for crypto and stock buys from Talk (not your main cash)"
              className={cx("inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11.5px] font-semibold transition-colors", showWallets ? "border-sky-400/60 bg-sky-400/10 text-sky-300" : "border-line text-muted hover:text-text")}>
              <Wallet className="size-3.5" />Wallets{showWallets ? " ▴" : " ▾"}
            </button>
          </div>
          {showWallets && <TradingWallets scope="talk" title="Which wallet pays for buys from Talk" className="fade-up mb-2" compact />}
          <TalkComposer onSend={send} busy={busy} suggestions={suggestions} voice={!!talk?.talkPrefs.voice} book={book} onBook={setBook} ai={ai} onAi={setAi} narrate={narrate} onNarrate={setNarrate} narrScope={narrScope} onNarrScope={setNarrScope}
            placeholder={messages.length ? "Reply, or ask Merod anything…" : "Ask Merod anything, or just talk…"} />
          <p className="mt-1.5 text-center text-[10.5px] text-faint">Every plan runs through the same preview, risk checks, approval and audit log as Classic mode.</p>
        </div>
      </div>
    </div>
  );
}
