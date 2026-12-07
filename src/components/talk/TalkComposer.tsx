"use client";
import { usePopSide } from "@/lib/usePopSide";
import { Children, cloneElement, isValidElement, useEffect, useRef, useState } from "react";
import { Cpu, ArrowUp, AtSign, Mic, Loader2, Zap, Sparkles, Bot, Brain, FlaskConical, Lightbulb, MessageSquare, Wand2, Crosshair, Megaphone, BellOff, Layers } from "lucide-react";
import { useShell } from "@/components/shell/context";
import { useApi } from "@/lib/api";
import { cx } from "@/components/ui";
import { AttachButton, AttachmentChips, filesFrom, useAttachments } from "@/components/shell/Attachments";
import { GhostText, TypeAheadList, useTypeAhead } from "@/components/shell/TypeAhead";
import { SkillsMenu } from "@/components/shell/SkillsMenu";
import { UpdateRecord } from "./UpdateRecord";
import { MicButton } from "@/components/shell/MicButton";
import { droppedLinks } from "@/components/shell/AdvisorPanel";
import { AutonBrainPicker } from "@/components/auton/AutonBrain";

/** Talk composer: text (and optional browser speech-to-text), Attach, Paper badge, @Agents, suggestion pills. Sends via the existing prompt API. */
export function TalkComposer({ onSend, busy, suggestions, placeholder, voice, book = "paper", onBook, ai = "merod", onAi, narrate = false, onNarrate, narrScope = "all", onNarrScope }: { onSend: (t: string, attachmentIds?: string[]) => void; busy: boolean; suggestions: string[]; placeholder: string; voice: boolean; book?: "paper" | "live"; onBook?: (b: "paper" | "live") => void; ai?: "merod" | "openai" | "anthropic" | "auton" | "all"; onAi?: (a: "merod" | "openai" | "anthropic" | "auton" | "all") => void; narrate?: boolean; onNarrate?: (on: boolean) => void; narrScope?: "all" | "tab"; onNarrScope?: (v: "all" | "tab") => void }) {
  const { user } = useShell();
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [suggOpen, setSuggOpen] = useState(false);
  const suggPop = usePopSide(suggOpen, 320);
  const rec = useRef<any>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const agents = useApi<any>(agentsOpen ? "/api/agents" : null);
  const [speech, setSpeech] = useState(false);
  useEffect(() => { setSpeech(typeof window !== "undefined" && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition)); }, []);
  useEffect(() => { ta.current?.focus(); }, []);
  useEffect(() => { const el = ta.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(180, el.scrollHeight)}px`; } }, [text]);

  const att = useAttachments();
  // Send as: a normal prompt, a Skill (overall decision making, permanent) or a Point (a specific instruction, can expire).
  const [sendAs, setSendAs] = useState<"prompt" | "skill" | "point">("prompt");
  const ahead = useTypeAhead(text, (t) => { setText(t); requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(t.length, t.length); } }); });
  // Files can be sent on their own (Merod summarizes them) or with a prompt; it waits while any are still uploading.
  const send = (t = text) => {
    const v = t.trim();
    if ((!v && !att.ids.length) || busy || att.uploading) return;
    onSend(sendAs === "prompt" || !v ? v : `create a ${sendAs}: ${v}`, att.ids.length ? att.ids : undefined); setText(""); att.clear(); setSendAs("prompt");
  };
  function toggleVoice() { // browser speech → text only; nothing is sent until you press send
    if (listening) { rec.current?.stop(); return; }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const r = new SR(); rec.current = r;
    r.lang = navigator.language || "en-US"; r.interimResults = true; r.continuous = false;
    const base = text ? `${text} ` : "";
    r.onresult = (e: any) => setText(base + Array.from(e.results).map((x: any) => x[0].transcript).join(""));
    r.onend = () => setListening(false); r.onerror = () => setListening(false);
    setListening(true); r.start();
  }
  return (
    <div className="space-y-2.5">
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestions.slice(0, 4).map((s) => (
            <button key={s} onClick={() => send(s)} disabled={busy} className="rounded-full border border-line-2 bg-panel/60 px-3 py-1.5 text-[12.5px] text-muted hover:border-accent/60 hover:text-text disabled:opacity-50">↳ {s}</button>
          ))}
        </div>
      )}
      <div className="relative rounded-2xl border border-accent/40 bg-panel/80 p-3 shadow-[0_0_40px_-12px_rgba(214,179,122,.35)] focus-within:border-accent/70"
        onDragOver={(e) => { const t = [...e.dataTransfer.types]; if (t.includes("Files") || t.includes("text/uri-list") || t.includes("text/plain")) e.preventDefault(); }}
        onDrop={(e) => { const f = filesFrom(e.dataTransfer); if (f.length) { e.preventDefault(); att.add(f); return; } const l = droppedLinks(e); if (l) { e.preventDefault(); setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}${l} `); } }}>
        <TypeAheadList list={ahead.list} idx={ahead.idx} onPick={ahead.pick} query={text} />
        <AttachmentChips items={att.items} onRemove={att.remove} className="mb-2" />
        <div className="relative">
          <GhostText text={text} ghost={ahead.ghost} className="px-1 text-[15.5px]" />
          <textarea ref={ta} value={text} onChange={(e) => setText(e.target.value)} rows={1} placeholder={placeholder}
            onPaste={(e) => { const f = filesFrom(e.clipboardData); if (f.length) { e.preventDefault(); att.add(f); } }}
            onBlur={() => setTimeout(ahead.hide, 150)}
            onKeyDown={(e) => { if (ahead.onKeyDown(e)) return; if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            className="relative w-full resize-none bg-transparent px-1 text-[15.5px] outline-none placeholder:font-serif placeholder:italic placeholder:text-faint" />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {/* Money: where trades and bots from this prompt go */}
          <ControlGroup label="Money">
            <Seg on={book === "paper"} onClick={() => onBook?.("paper")} icon={FlaskConical} title="Practice with virtual funds">Paper</Seg>
            <Seg on={book === "live"} tone="down" icon={Zap} title="Trades and bots from your prompts use your real accounts: crypto through your exchange or Merod Wallet, stocks through your broker. Needs the Real money switch and 2FA."
              onClick={() => { if (book !== "live" && !confirm("Use real money for trades and bots from your prompts? Crypto goes through your exchange or Merod Wallet, stocks through your broker.")) return; onBook?.("live"); }}>Real money</Seg>
          </ControlGroup>
          {/* AI: who answers */}
          <ControlGroup label="AI">
            <Seg on={ai === "merod"} onClick={() => onAi?.("merod")} icon={Sparkles} title="Merod's built-in rules: trades, bots, settings, mimic and market data. No key needed.">Tomo</Seg>
            <Seg on={ai === "openai"} onClick={() => onAi?.("openai")} icon={Bot} title="Answers and plans from OpenAI, using your own OpenAI key (Broker & AI keys).">OpenAI</Seg>
            <Seg on={ai === "anthropic"} onClick={() => onAi?.("anthropic")} icon={Brain} title="Answers and plans from Claude, using your own Claude key (Broker & AI keys).">Claude</Seg>
            <Seg on={ai === "auton"} onClick={() => onAi?.("auton")} icon={Cpu} title="Auton: Merod's autonomous trader. Tell it a goal (or just “start”) and it studies all your trades, bots, agents, skills, prompts and the whole market, then creates and runs its own bots, agents, skills, e-wallets, map and prompts within its budget (paper by default). Everything it does shows in Activity → Auton.">Auton</Seg>
            <Seg on={ai === "all"} onClick={() => onAi?.("all")} icon={Layers} title="All AIs together: Tomo's rules read every prompt first, Claude and OpenAI work on it at the same time (you see both answers, and the plan they agree on is used), and Auton thinks with all of them.">All</Seg>
          </ControlGroup>
          {ai === "auton" && <AutonBrainPicker label="Auton +" />}
          {/* Talk: every bot, agent and trade (current and future) reports to you in this conversation as it happens */}
          {onNarrate && (
            <ControlGroup label="Talk">
              <Seg on={!narrate} onClick={() => onNarrate(false)} icon={BellOff} title="Off: bots, agents and trades don't post here (everything is still in Activity)">Off</Seg>
              {narrate && onNarrScope && <>
                <Seg on={narrScope === "all"} onClick={() => onNarrScope("all")} icon={Megaphone} title="Announce everything happening across Merod: every trade, bot, AI bot, Auton, auto trading, Tomo (autopilot and tips), Mimic, signal, warning, alert, e-wallet deposit, schedule, Map run, lesson learned, deposit/withdrawal and switch — plus a recap every 15 minutes">All</Seg>
                <Seg on={narrScope === "tab"} onClick={() => onNarrScope("tab")} icon={Megaphone} title="Announce only what this tab started (its prompts' trades, its bots, AI bots and Auton)">Tab</Seg>
              </>}
              <Seg on={narrate} onClick={() => onNarrate(true)} icon={Megaphone} title="On: every bot, agent, Auto/Tomo, Mimic and trade action is posted into this conversation as it happens (and spoken if voice is on). Applies to all current and future bots and agents.">On</Seg>
            </ControlGroup>
          )}
          {/* Send as: what this message becomes */}
          <ControlGroup label="Send as">
            <Seg on={sendAs === "prompt"} onClick={() => setSendAs("prompt")} icon={MessageSquare} title="A normal prompt: Merod does it now">Prompt</Seg>
            <Seg on={sendAs === "skill"} onClick={() => setSendAs("skill")} icon={Wand2} title="Save as a Skill: a lasting rule for overall decision making (Tomo, OpenAI, Claude, bots, agents)">Skill</Seg>
            <Seg on={sendAs === "point"} onClick={() => setSendAs("point")} icon={Crosshair} title="Save as a Point: a specific instruction to follow now; add 'today', 'for 2 hours' or 'until Friday' to make it expire">Point</Seg>
          </ControlGroup>
          {(ai === "openai" || ai === "anthropic") && <a href={ai === "openai" ? "https://platform.openai.com/settings/organization/billing/" : "https://console.anthropic.com/settings/billing"} target="_blank" rel="noreferrer noopener" className="text-[11px] text-accent-2 underline underline-offset-2 hover:text-text">{ai === "openai" ? "OpenAI" : "Claude"} credits →</a>}
          <span className="hidden h-6 w-px bg-line sm:block" aria-hidden />
          {/* Tools */}
          <UpdateRecord />
          <div className="relative" ref={suggPop.ref}>
            <button onClick={() => setSuggOpen((o) => !o)} aria-expanded={suggOpen} className={cx("flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px]", suggOpen ? "border-accent/50 text-accent-2" : "border-line text-muted hover:text-text")}><Lightbulb className="size-3.5" /> Suggestions</button>
            {suggOpen && (
              <div className={cx("absolute bottom-10 z-30 max-h-72 w-80 overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-2xl", suggPop.cls)} onMouseLeave={() => setSuggOpen(false)}>
                {SUGGESTION_GROUPS.map(([group, items]) => (
                  <div key={group} className="mb-1">
                    <div className="px-2 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-faint">{group}</div>
                    {(group === "For you" ? [...new Set([...suggestions, ...items])].slice(0, 6) : items).map((s) => (
                      <button key={s} onClick={() => { setText(s); setSuggOpen(false); ta.current?.focus(); }} className="block w-full rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-panel-2">{s}</button>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
          <SkillsMenu onInsert={(t) => { setText(t); ta.current?.focus(); }} />
          <AttachButton onFiles={att.add} />
          <div className="relative">
            <button onClick={() => setAgentsOpen((o) => !o)} className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12.5px] text-muted hover:text-text"><AtSign className="size-3.5" /> Agents</button>
            {agentsOpen && (
              <div className="absolute bottom-10 left-0 z-30 max-h-64 w-60 overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-2xl" onMouseLeave={() => setAgentsOpen(false)}>
                {!agents.data && <p className="px-2 py-2 text-[12px] text-faint">Loading…</p>}
                {agents.data && !(agents.data.agents ?? []).length && <p className="px-2 py-2 text-[12px] text-faint">No agents yet. Try “create 3 agents that trade Solana meme coins”.</p>}
                {(agents.data?.agents ?? []).slice(0, 30).map((a: any) => (
                  <button key={a.id} onClick={() => { setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}@${a.name} `); setAgentsOpen(false); ta.current?.focus(); }}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-panel-2">
                    <span className="truncate">{a.name}</span><span className="shrink-0 text-[10.5px] text-faint">{a.status}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {listening && <span className="flex h-6 items-end gap-0.5" aria-hidden>{[3, 6, 4, 8, 5, 7, 3].map((h, i) => <span key={i} className="w-0.5 animate-pulse rounded bg-accent-2" style={{ height: h * 2.5, animationDelay: `${i * 90}ms` }} />)}</span>}
            <MicButton value={text} onChange={(t) => { setText(t); ta.current?.focus(); }} size="lg" className="rounded-full border border-line-2" />
            <button onClick={() => send()} disabled={busy || att.uploading || (!text.trim() && !att.ids.length)} aria-label="Send" className="flex size-10 items-center justify-center rounded-full border border-line-2 text-text hover:border-accent/60 disabled:opacity-40">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Ready-made prompts for the Suggestions menu, grouped by what they do. */
const SUGGESTION_GROUPS: [string, string[]][] = [
  ["For you", ["How is my portfolio doing?", "What moved my portfolio today?"]],
  ["Trade", ["Buy $100 of SOL", "Sell 25% of my biggest winner", "Buy $500 of NVDA if it dips 3%, take profit at 8%"]],
  ["Bots", ["Pick the top 20 Solana meme coin gainers, buy $10 each, sell at 2% profit, repeat", "Create 3 agents that trade Solana meme coins", "Make a bot that buys ETH at a 3% dip and sells at 5% profit"]],
  ["Mimic", ["Mimic the top 50 stock and crypto traders this week", "Mimic the top ROI earner for Solana meme coins this week"]],
  ["Settings", ["Turn off risk flagging for all bots", "Turn Tomo Autopilot on", "Risk level 80, per trade $50, take profit 10%, stop loss 3%", "Open purchase history"]],
];

/** A small labelled group of segmented buttons ("Money", "AI"). */
/** A labelled switch group that collapses to the selected option and expands on hover (or keyboard focus / tap). */
function ControlGroup({ label, children }: { label: string; children: React.ReactNode }) {
  // Collapsed: only the selected option sits in the row (so the row never jumps). Hover, focus or tap opens all the
  // options in a small pop-up above it; picking one closes it.
  const [open, setOpen] = useState(false);
  const closeT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const items = Children.toArray(children).filter(isValidElement) as React.ReactElement<any>[];
  const selected = items.find((c) => c.props.on) ?? items[0];
  const show = () => { if (closeT.current) clearTimeout(closeT.current); setOpen(true); };
  const hide = () => { if (closeT.current) clearTimeout(closeT.current); closeT.current = setTimeout(() => setOpen(false), 120); };
  return (
    <div className="relative flex items-center gap-1.5" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-faint">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex h-8 items-center rounded-lg border border-line bg-bg/40 p-0.5 text-[12px]">
        {selected && cloneElement(selected, { onClick: () => setOpen((o) => !o), title: `${label}: ${typeof selected.props.children === "string" ? selected.props.children : ""} — tap or hover to change` })}
      </div>
      {open && (
        <div role="radiogroup" aria-label={`${label} options`} className="absolute bottom-full left-0 z-40 mb-1.5 flex h-9 items-center gap-0.5 rounded-lg border border-line bg-panel p-0.5 text-[12px] shadow-2xl" onMouseEnter={show} onMouseLeave={hide}>
          {items.map((c) => cloneElement(c, { key: c.key, onClick: () => { c.props.onClick(); setOpen(false); } }))}
        </div>
      )}
    </div>
  );
}

/** One option inside a ControlGroup. */
function Seg({ on, onClick, icon: Icon, title, tone, children }: { on: boolean; onClick: () => void; icon: any; title?: string; tone?: "down"; children: React.ReactNode }) {
  return (
    <button role="radio" aria-checked={on} onClick={onClick} title={title}
      className={cx("flex h-full items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 transition-colors", on ? (tone === "down" ? "bg-down-soft/60 text-down ring-1 ring-down/40" : "bg-accent-soft/60 text-accent-2 ring-1 ring-accent/40") : "text-muted hover:bg-panel-2 hover:text-text")}>
      <Icon className="size-3.5" />{children}
    </button>
  );
}
