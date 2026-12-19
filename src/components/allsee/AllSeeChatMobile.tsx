"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Eye, Loader2, MessageCircle, X } from "lucide-react";
import { api } from "@/lib/api";
import { cx } from "@/components/ui";
import { PlanCard } from "@/components/shell/PlanCard";

const CHIPS = [
  "How is AllSee doing?",
  "What are you holding?",
  "Sell all profits",
  "Scan now",
  "$50 each",
  "Sell at 3%",
  "Which wallet pays for crypto?",
  "Revamp",
];

/**
 * AllSee chat for phones: a floating "Ask AllSee" button above the bottom bar opens a full-screen chat with this AllSee tab.
 * Same pipeline as the desktop prompt bar on the AllSee page (Merod AI in AllSee mode, for this tab): change settings by
 * typing, buy, sell, ask how it's doing, pick wallets. Each tab keeps its own conversation in this browser.
 */
export function AllSeeChatMobile({ inst, name, onChanged }: { inst: number; name: string; onChanged?: () => void }) {
  const key = `merod-allsee-chat-${inst}`;
  const [open, setOpen] = useState(false);
  const [conv, setConv] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // This tab's conversation (remembered in this browser).
  useEffect(() => { try { setConv(localStorage.getItem(key)); } catch { setConv(null); } setMessages([]); }, [key]);
  useEffect(() => {
    if (!open || !conv || messages.length) return;
    api<any>(`/api/ai/conversations?c=${conv}`).then((r) => setMessages(r.messages ?? [])).catch(() => { try { localStorage.removeItem(key); } catch { /* ignore */ } setConv(null); });
  }, [open, conv]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "end" })); }, [open, messages.length, busy]);
  // No page scrolling behind the chat while it's open.
  useEffect(() => { if (!open) return; const o = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = o; }; }, [open]);

  async function send(t = text) {
    const value = t.trim();
    if (!value || busy) return;
    setBusy(true); setText("");
    setMessages((m) => [...m, { id: `u${Date.now()}`, role: "user", content: value }]);
    try {
      const r: any = await api("/api/ai/prompt", { method: "POST", json: { text: value, conversationId: conv, context: "allsee", allseeInstance: inst, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      if (r.conversationId && r.conversationId !== conv) { setConv(r.conversationId); try { localStorage.setItem(key, r.conversationId); } catch { /* ignore */ } }
      setMessages((m) => [...m, ...(Array.isArray(r.messages) && r.messages.length ? r.messages : [r.message])]);
      onChanged?.();
    } catch (e: any) {
      setMessages((m) => [...m, { id: `e${Date.now()}`, role: "assistant", content: e.message, status: "error" }]);
    } finally { setBusy(false); }
  }
  function fresh() {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
    setConv(null); setMessages([]); input.current?.focus();
  }

  return (
    <>
      {!open && (
        <button onClick={() => { setOpen(true); setTimeout(() => input.current?.focus(), 250); }} aria-label={`Ask ${name}`}
          className="fade-up fixed right-4 z-40 flex items-center gap-1.5 rounded-full border border-accent/50 bg-panel/95 px-4 py-2.5 text-[13.5px] font-semibold text-accent-2 shadow-[0_6px_24px_rgba(0,0,0,0.45),0_0_18px_rgba(214,179,122,0.25)] backdrop-blur active:scale-[0.97] lg:hidden"
          style={{ bottom: "calc(4.75rem + env(safe-area-inset-bottom))" }}>
          <MessageCircle className="size-4" />Ask AllSee
        </button>
      )}
      {open && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-bg lg:hidden" style={{ height: "100dvh" }} role="dialog" aria-label={`Chat with ${name}`}>
          <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5" style={{ paddingTop: "calc(0.625rem + env(safe-area-inset-top))" }}>
            <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent-2"><Eye className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14.5px] font-semibold">Ask {name}</div>
              <div className="text-[11px] text-faint">Change its settings, buy, sell, or ask how it&apos;s doing</div>
            </div>
            {messages.length > 0 && <button onClick={fresh} className="rounded-lg border border-line px-2 py-1 text-[11.5px] text-muted active:bg-panel-2">New chat</button>}
            <button onClick={() => setOpen(false)} className="rounded-lg p-2 text-muted active:bg-panel-2" aria-label="Close chat"><X className="size-5" /></button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
            {!messages.length && !busy && (
              <div className="pt-6 text-center">
                <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-2xl bg-accent/15 text-accent-2"><Eye className="size-6" /></div>
                <div className="text-[16px] font-semibold">What should {name} do?</div>
                <p className="mx-auto mt-1 max-w-[300px] text-[12.5px] text-muted">Type anything, like “$100 each”, “sell at 3%”, “buy SOL”, “top 10 coins” or “how much profit can I take?”.</p>
              </div>
            )}
            <div className="space-y-3">
              {messages.map((m: any) => m.role === "user" ? (
                <div key={m.id} className="flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-accent/20 px-3 py-2 text-[14px]">{m.content}</div></div>
              ) : (
                <div key={m.id} className="max-w-full">
                  <div className={cx("whitespace-pre-wrap break-words rounded-2xl rounded-bl-md border px-3 py-2 text-[14px]", m.status === "error" ? "border-down/40 bg-down/10 text-down" : "border-line bg-panel")}>{String(m.content ?? "").replace(/^AllSee(?:#\d+)?:\s*/, "")}</div>
                  {m.plan && !(m.plan.type === "executed" && m.plan.detail === "AllSee") && <div className="mt-1"><PlanCard message={m} onChip={(s) => send(s)} onDone={() => onChanged?.()} /></div>}
                </div>
              ))}
              {busy && <div className="flex items-center gap-2 px-1 text-[13px] text-muted"><Loader2 className="size-4 animate-spin" />{name} is on it…</div>}
            </div>
            <div ref={bottom} className="h-1" />
          </div>

          <div className="shrink-0 border-t border-line bg-bg-2/95 px-3 pt-2" style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))" }}>
            <div className="-mx-3 mb-2 flex gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none]">
              {CHIPS.map((c) => <button key={c} onClick={() => send(c)} disabled={busy} className="shrink-0 rounded-full border border-line px-3 py-1.5 text-[12.5px] text-muted active:bg-panel-2 disabled:opacity-50">{c}</button>)}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2">
              <textarea ref={input} value={text} onChange={(e) => setText(e.target.value)} rows={1} enterKeyHint="send"
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder={`Tell ${name} what to do…`}
                className="max-h-32 min-h-[44px] flex-1 resize-none rounded-2xl border border-line bg-panel px-3.5 py-2.5 text-[16px] text-text outline-none focus:border-accent/60" />
              <button type="submit" disabled={!text.trim() || busy} aria-label="Send"
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-black disabled:bg-panel-2 disabled:text-faint">
                {busy ? <Loader2 className="size-5 animate-spin" /> : <ArrowUp className="size-5" />}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
