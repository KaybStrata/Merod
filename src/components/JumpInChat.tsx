"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { TalkComposer } from "@/components/talk/TalkComposer";
import { PlanCard } from "@/components/shell/PlanCard";

type AI = "merod" | "openai" | "anthropic" | "auton" | "all";

/**
 * The full Merod prompt box inside Jump in: every AI (Modo, OpenAI, Claude, Auton, All), Paper/Real switch, Send as,
 * Skills, Learn, Suggestions and attachments. Replies (and their plan cards) show right above it.
 */
export function JumpInChat() {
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
  return (
    <div className="rounded-xl border border-line bg-bg-2 p-2.5">
      <div className="mb-1.5 px-1 text-[12px] font-semibold">Ask Merod <span className="font-normal text-muted">· e.g. “jump in with $500, top 3, 2% per loop, stop loss 4%” or “how much did my bots make today, sold only?”</span></div>
      {msgs.length > 0 && (
        <div className="mb-2 max-h-80 space-y-2 overflow-y-auto rounded-lg border border-line/60 bg-bg/40 p-2 text-[12.5px]">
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
      <TalkComposer onSend={send} busy={busy} suggestions={["jump in", "show my real money", "how much did I make today, sold only?", "which bots are most profitable?"]}
        placeholder="Ask Merod anything — trades, bots, real money, Jump in…" voice={false} book={book} onBook={setBook} ai={ai} onAi={setAi} />
    </div>
  );
}
