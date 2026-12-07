"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/lib/api";
import { TalkComposer } from "@/components/talk/TalkComposer";
import { PlanCard } from "@/components/shell/PlanCard";
import { Logo } from "@/components/shell/Logo";
import { cx } from "@/components/ui";

type AI = "merod" | "openai" | "anthropic" | "auton" | "all";

/**
 * The full Merod prompt box inside Jump in: every AI (Tomo, OpenAI, Claude, Auton, All), Paper/Real switch, Send as,
 * Skills, Learn, Suggestions and attachments. Replies (and their plan cards) show right above it.
 */
/** Also used elsewhere (e.g. Mimic) with its own title, examples and suggestions: it answers anything either way. */
export function JumpInChat({ floating = false, hint, suggestions, placeholder }: { floating?: boolean; hint?: string; suggestions?: string[]; placeholder?: string }) {
  // Floating mode: a medium prompt box at the bottom middle that folds away with the Merod button (bottom right).
  // Open on big screens; on phones it starts folded (it would cover the list) until you open it with the Merod button.
  const [shown, setShown] = useState(() => {
    try { const v = localStorage.getItem("merod-jump-chat"); if (v) return v !== "0"; } catch { /* ignore */ }
    return typeof window === "undefined" || window.innerWidth >= 640;
  });
  const toggleShown = () => setShown((v) => { try { localStorage.setItem("merod-jump-chat", v ? "0" : "1"); } catch { /* ignore */ } return !v; });
  const [conv, setConv] = useState<string | undefined>();
  const [msgs, setMsgs] = useState<{ role: "user" | "assistant"; text: string; m?: any }[]>([]);
  const [busy, setBusy] = useState(false);
  const [ai, setAi] = useState<AI>(() => { try { return (localStorage.getItem("merod-talk-ai") as AI) || "merod"; } catch { return "merod"; } });
  const [book, setBook] = useState<"paper" | "live">("live");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);
  async function send(text: string, attachmentIds?: string[]) {
    if (!text.trim() && !attachmentIds?.length) return;
    setMsgs((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const r: any = await api("/api/ai/prompt", { method: "POST", json: { text, conversationId: conv, book, provider: ai, attachmentIds, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      setConv(r.conversationId);
      setMsgs((m) => [...m, { role: "assistant", text: r.message?.content ?? "", m: r.message }]);
    } catch (e: any) { setMsgs((m) => [...m, { role: "assistant", text: `⚠️ ${e.message}` }]); }
    finally { setBusy(false); }
  }
  const box = (
    <div className={floating ? "rounded-2xl border border-accent/40 bg-bg-2 p-2.5 shadow-[0_20px_60px_rgba(0,0,0,.7)]" : "rounded-xl border border-line bg-bg-2 p-2.5"}>
      <div className="mb-1.5 px-1 text-[12px] font-semibold">Ask Merod <span className="font-normal text-muted">· {hint ?? "e.g. “jump in with $500, top 3, 2% per loop, stop loss 4%” or “how much did my bots make today, sold only?”"}</span></div>
      {msgs.length > 0 && (
        <div className="mb-2 max-h-[40vh] space-y-2 overflow-y-auto rounded-lg border border-line/60 bg-bg/40 p-2 text-[12.5px]">
          {msgs.map((x, i) => (
            <div key={i} className={x.role === "user" ? "ml-auto w-fit max-w-[85%] rounded-xl bg-accent-soft px-3 py-1.5" : "max-w-[95%]"}>
              <div className="whitespace-pre-wrap leading-relaxed">{x.text}</div>
              {x.m && <PlanCard message={x.m} onChip={(s) => send(s)} />}
            </div>
          ))}
          {busy && <div className="text-faint">Merod is thinking…</div>}
          <div ref={end} />
        </div>
      )}
      <TalkComposer onSend={send} busy={busy} suggestions={suggestions ?? ["jump in", "show my real money", "how much did I make today, sold only?", "which bots are most profitable?"]}
        placeholder={placeholder ?? "Ask Merod anything — trades, bots, real money, Jump in…"} voice={false} book={book} onBook={setBook} ai={ai} onAi={setAi} />
    </div>
  );
  if (!floating) return box;
  if (typeof document === "undefined") return null;
  return createPortal(
    <div onClick={(e) => e.stopPropagation()}>
      {shown && <div className="fixed bottom-4 left-1/2 z-[85] w-[min(720px,calc(100vw-110px))] -translate-x-1/2">{box}</div>}
      <button onClick={toggleShown} aria-expanded={shown} title={shown ? "Fold the prompt box away" : "Open the Merod prompt box"}
        className={cx("fixed bottom-5 right-5 z-[86] flex size-14 items-center justify-center rounded-full border bg-bg-2 shadow-[0_10px_40px_rgba(0,0,0,.6)] transition-transform hover:scale-105", shown ? "border-accent/70" : "border-line-2")}>
        <span className="-ml-1 scale-75"><Logo compact /></span>
      </button>
    </div>, document.body);
}