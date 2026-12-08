"use client";
import { useEffect, useRef, useState } from "react";
import { useThrottled } from "@/lib/throttle";
import { usePathname, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Activity, X, Maximize2, Minimize2, Brain, Target, CheckCircle2, AlertTriangle, BarChart3, Gauge } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { capFeed } from "@/lib/feed";
import { ItemHeader, type FeedCoin } from "@/components/activity/ItemHeader";
import { WhyLine } from "@/components/agents/Why";
import { useRealtime } from "@/components/shell/context";
import { cx } from "@/components/ui";
import { PortfolioSpark } from "./PortfolioSpark";
import { explainActivity } from "@/lib/explainActivity";
import { ScopePnlCard, type PnlScope } from "@/components/ScopePnl";
import { OptionsPanel } from "@/components/OptionsPanel";
import { TimeDial } from "@/components/TimeDial";
import { secLabel } from "@/lib/timeDial";
import { TakeProfit } from "@/components/TakeProfit";

type Item = { id: string; at: string; source: string; kind: string; actor: string; title: string; body?: string; link?: string; side?: "buy" | "sell"; pnl?: number; pnlPct?: number; coin?: FeedCoin; eventId?: number };
const KIND: Record<string, [any, string]> = {
  thought: [Brain, "text-[#c9b6ff]"], analysis: [BarChart3, "text-up"], decision: [Target, "text-[#8fbcff]"],
  execution: [CheckCircle2, "text-up"], warning: [AlertTriangle, "text-warn"], state: [Gauge, "text-muted"],
};
const SOURCES: [string, string][] = [["all", "All"], ["order", "Trades"], ["bot", "Bots"], ["auto", "Auto"], ["copy", "Mimic"], ["auton", "Auton"], ["switches", "Switches"], ["jumpin", "Jump in"], ["tomo", "Tomo"], ["modo", "Autopilot"], ["update", "Learning"], ["buy", "Buys"], ["sell", "Sells"], ["profit", "Profit"], ["loss", "Loss"]];
/** Profit / Loss: closed trades by realized P&L in $ (or % for theoretical Auto/Tomo trades with no order). */
const pnlOf = (i: Item) => i.pnl ?? i.pnlPct;
const hms = (t: string) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true });

/** "Activity" button in the Talk top bar: opens a live side panel of everything trading for you, without leaving Talk. */
/** Activity filter → which trades its P&L graph covers. */
const FILTER_SCOPE: Record<string, PnlScope | undefined> = { order: "trades", buy: "trades", sell: "trades", profit: "trades", loss: "trades", bot: "bot", agent: "bot", auto: "auto", modo: "modo", copy: "copy", auton: "auton", switches: "switches", jumpin: "jumpin" };

export function TalkActivity() {
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState<{ item: Item; rect: DOMRect } | null>(null);
  // Each Talk tab (conversation) has its own Activity and P&L: only what that tab started. "Everything" = all of Merod.
  const sp = useSearchParams(), pathname = usePathname();
  const conv = pathname === "/talk" ? sp.get("c") : null;
  // Which tab's activity to show: the open tab (default), any other Talk tab by name, or everything.
  const [pick, setPick] = useState<string | null>("all"); // null = the tab you're in; "all" = everything (default)
  useEffect(() => { setPick("all"); }, [conv]);
  const effConv = pick === "all" ? null : pick ?? conv;
  const scope: "tab" | "all" = effConv ? "tab" : "all";
  const convList = useApi<any>(open ? "/api/ai/conversations" : null);
  const tabIds: string[] = (() => { try { const v = JSON.parse(localStorage.getItem("merod-talk-tabs") ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } })();
  const titleOf = (id: string) => (convList.data?.conversations ?? []).find((c: any) => c.id === id)?.title || "Conversation";
  const tabsShown = [...new Set([...(conv ? [conv] : []), ...tabIds])].filter((id) => !convList.data || (convList.data.conversations ?? []).some((c: any) => c.id === id));
  const convRef = useRef(effConv); convRef.current = effConv;
  const [items, setItems] = useState<Item[]>([]);
  const [src, setSrc] = useState("all");
  // Wide view: the panel opens out — P&L and filters stay on the left, the activity list gets the rest of the screen.
  const [wide, setWide] = useState(() => { try { return localStorage.getItem("merod-activity-wide") === "1"; } catch { return false; } });
  const toggleWide = () => setWide((w) => { try { localStorage.setItem("merod-activity-wide", w ? "0" : "1"); } catch { /* ignore */ } return !w; });
  // Trading | Options: the Options side shows option contracts, option trades and their own P&L.
  const [book, setBook] = useState<"trading" | "options">(() => { try { return localStorage.getItem("merod-activity-book") === "options" ? "options" : "trading"; } catch { return "trading"; } });
  const pickBook = (b: "trading" | "options") => { setBook(b); try { localStorage.setItem("merod-activity-book", b); } catch { /* ignore */ } };
  const [fresh, setFresh] = useState(0);
  const last = useRef(0);
  const openRef = useRef(false); openRef.current = open;
  async function pull(initial = false) {
    try {
      const c = convRef.current, qs = [initial || !last.current ? null : `since=${last.current - 2000}`, c ? `conv=${c}` : null].filter(Boolean).join("&");
      const r: any = await api(`/api/live-stream${qs ? `?${qs}` : ""}`);
      if (convRef.current !== c) return; // switched tabs while loading
      last.current = r.now;
      setItems((cur) => {
        const seen = new Set(cur.map((i) => i.id));
        const add = (r.items as Item[]).filter((i) => !seen.has(i.id));
        if (add.length && !initial && !openRef.current) setFresh((n) => n + add.length);
        return capFeed([...add, ...cur], 300);
      });
    } catch { /* keep the last list */ }
  }
  // Any filter other than All is fetched from the server (last 30 days), so busy bots can't crowd trades out of the list.
  const [filtered, setFiltered] = useState<{ key: string; items: Item[] } | null>(null);
  const srcRef = useRef(src); srcRef.current = src;
  // Profit / Loss: a live total for any window picked on the dial (1 minute … 5 years).
  const [dialSec, setDialSec] = useState(86_400);
  const dialRef = useRef(dialSec); dialRef.current = dialSec;
  const [summary, setSummary] = useState<{ gains: number; losses: number; net: number; wins: number; losers: number; best: number; worst: number } | null>(null);
  async function pullFiltered(key = srcRef.current) {
    if (key === "all") return;
    try {
      const c = convRef.current;
      const win = key === "profit" || key === "loss" ? `&seconds=${dialRef.current}` : "";
      const r: any = await api(`/api/live-stream?filter=${key}&limit=300${c ? `&conv=${c}` : ""}${win}`);
      if (srcRef.current === key) { setFiltered({ key, items: r.items as Item[] }); setSummary(r.summary ?? null); }
    } catch { /* keep the last list */ }
  }
  // Poll every 4 s while the panel is open; every 20 s while closed (just to keep the new-item badge current).
  useEffect(() => { pull(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === "visible") pull(); }, open ? 4000 : 20_000); return () => clearInterval(t); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || src === "all") return;
    pullFiltered(src);
    const t = setInterval(() => { if (document.visibilityState === "visible") pullFiltered(src); }, src === "profit" || src === "loss" ? 4000 : 8000);
    return () => clearInterval(t);
  }, [open, src, effConv, dialSec]); // eslint-disable-line react-hooks/exhaustive-deps
  // Switching tab (or scope): start this tab's own feed fresh.
  useEffect(() => { last.current = 0; setItems([]); setFiltered(null); pull(true); }, [effConv]); // eslint-disable-line react-hooks/exhaustive-deps
  const kick = useThrottled(() => { if (!openRef.current) return; pull(); pullFiltered(); }, 2500);
  useRealtime((e) => { if (["agent", "bot_log", "fill", "order", "auto", "copy", "trade", "update", "advisor", "auton", "auto_modes", "training"].includes(e.type)) kick(); });
  const loadingFilter = src !== "all" && filtered?.key !== src;
  const shown = src === "all" ? items : filtered?.key === src ? filtered.items : [];
  const closed = shown.filter((i) => i.pnl !== undefined);
  const net = closed.reduce((s, i) => s + (i.pnl ?? 0), 0);

  return (
    <>
      <button onClick={() => { setOpen(true); setFresh(0); }} title="Real-time activity: thoughts, decisions and trades from your bots, agents, auto trading, Tomo and orders"
        className="relative flex h-8 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[12.5px] text-muted hover:border-accent/50 hover:text-text">
        <span className="size-1.5 rounded-full bg-up pulse-dot" /><Activity className="size-3.5" /><span className="hidden sm:inline">Activity</span>
        {fresh > 0 && <span className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-bold leading-4 text-bg">{fresh > 99 ? "99+" : fresh}</span>}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onClick={() => setOpen(false)}>
          <aside className={cx("flex h-full w-full flex-col border-l border-line bg-bg-2 shadow-2xl transition-[max-width] duration-200", wide ? "max-w-[1180px]" : "max-w-[420px]")} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <span className="flex items-center gap-2 text-sm font-semibold"><Activity className="size-4 text-accent-2" /> Activity <span className="flex items-center gap-1 rounded-full border border-up/40 px-2 py-0.5 text-[10px] font-semibold text-up"><span className="size-1.5 rounded-full bg-up pulse-dot" />LIVE</span></span>
              <div className="flex items-center gap-2">
                <button onClick={toggleWide} title={wide ? "Back to the narrow panel" : "Open the panel out: P&L stays on the left, activity gets the full width"}
                  className="flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[11.5px] text-muted hover:border-accent/50 hover:text-text">
                  {wide ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}{wide ? "Narrow" : "Wider"}
                </button>
                <Link href="/live" className="text-[11.5px] text-accent-2 hover:underline">Full screen →</Link>
                <button onClick={() => setOpen(false)} className="rounded-md p-1 text-muted hover:text-text" aria-label="Close"><X className="size-4" /></button>
              </div>
            </div>
            <div className={cx("flex min-h-0 flex-1", wide ? "flex-row" : "flex-col overflow-y-auto overscroll-contain")}>
            <div className={wide ? "flex w-[400px] shrink-0 flex-col overflow-y-auto border-r border-line" : "contents"}>
            {(conv || tabsShown.length > 0) && (
              <div className="flex items-center gap-1 overflow-x-auto border-b border-line px-3 py-1.5 text-[11.5px]">
                <span className="mr-1 shrink-0 text-faint">Showing</span>
                <button onClick={() => setPick("all")} className={cx("shrink-0 rounded-md px-2 py-0.5", scope === "all" ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>Everything</button>
                {tabsShown.map((id) => (
                  <button key={id} onClick={() => setPick(id === conv ? null : id)} title={`Only what the “${titleOf(id)}” tab started`}
                    className={cx("max-w-[150px] shrink-0 truncate rounded-md px-2 py-0.5", effConv === id ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>
                    {id === conv ? "● " : ""}{titleOf(id)}
                  </button>
                ))}
              </div>
            )}
            <div className="flex gap-1 border-b border-line px-3 py-1.5 text-[12px]">
              {(["trading", "options"] as const).map((b) => (
                <button key={b} onClick={() => pickBook(b)} title={b === "options" ? "Calls and puts: contracts you hold, option trades and their P&L (paper)" : "Coins and stocks: everything trading for you"}
                  className={cx("flex-1 rounded-md px-2 py-1 font-semibold", book === b ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>{b === "trading" ? "Trading" : "Options"}</button>
              ))}
            </div>
            {book === "options" ? (
              <ScopePnlCard key={`options-${effConv ?? "all"}`} scope="options" conv={effConv} className="border-b border-line px-4 py-3" />
            ) : (<>
            {/* Each filter has its own P&L graph (only that group's trades; only this tab's when "This tab only"). */}
            {FILTER_SCOPE[src]
              ? <ScopePnlCard key={`${src}-${effConv ?? "all"}`} scope={FILTER_SCOPE[src]!} conv={effConv} className="border-b border-line px-4 py-3" />
              : effConv
              ? <ScopePnlCard key={`tab-${effConv}`} scope="trades" conv={effConv} title={effConv === conv ? "This tab" : `Tab “${titleOf(effConv).slice(0, 30)}”`} className="border-b border-line px-4 py-3" />
              : <div className="border-b border-line px-4 py-3"><div className="mb-1 text-[11px] font-semibold text-muted">Portfolio · P&L</div><PortfolioSpark height={70} /></div>}
            <TakeProfit key={`take-${src}`} variant="slim" only={({ copy: "copy", auton: "auton", auto: "auto", bot: "bot", agent: "agent" } as Record<string, string>)[src]} className="border-b px-4 py-2.5" />
            <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
              {SOURCES.map(([k, l]) => (
                <button key={k} onClick={() => setSrc(k)} className={cx("rounded-md px-2 py-0.5 text-[11.5px]", src === k ? "bg-accent-soft text-accent-2" : "text-muted hover:text-text")}>{l}</button>
              ))}
            </div>
            {(src === "profit" || src === "loss") && (
              <div className="border-b border-line px-4 py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-semibold text-muted"><span className="size-1.5 rounded-full bg-up pulse-dot" />{src === "profit" ? "Profit" : "Losses"} · last {secLabel(dialSec)}{effConv ? " · this tab" : ""}</span>
                  {summary && <span className="text-[10.5px] text-faint">{summary.wins} win{summary.wins === 1 ? "" : "s"} · {summary.losers} loss{summary.losers === 1 ? "" : "es"}</span>}
                </div>
                {summary ? (() => {
                  const v = src === "profit" ? summary.gains : summary.losses;
                  return (
                    <>
                      <div className={cx("num mt-0.5 text-[1.7rem] font-semibold leading-tight", v > 0 ? "text-up" : v < 0 ? "text-down" : "text-text")}>{v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                      <div className="num text-[11px] text-muted">Net after losses {summary.net >= 0 ? "+" : "−"}${Math.abs(summary.net).toFixed(2)} · best +${Math.max(0, summary.best).toFixed(2)} · worst −${Math.abs(Math.min(0, summary.worst)).toFixed(2)}</div>
                    </>
                  );
                })() : <div className="mt-1 text-[11px] text-faint">Loading…</div>}
                <TimeDial value={dialSec} onChange={setDialSec} className="mt-2" />
              </div>
            )}
            {(src === "profit" || src === "loss" || src === "sell") && closed.length > 0 && (
              <div className="flex items-center justify-between border-b border-line px-4 py-1.5 text-[11.5px]">
                <span className="text-muted">{closed.length} closed trade{closed.length === 1 ? "" : "s"} shown</span>
                <span className={cx("num font-semibold", net >= 0 ? "text-up" : "text-down")}>Net {net >= 0 ? "+" : "−"}${Math.abs(net).toFixed(2)}</span>
              </div>
            )}
            </>)}
            </div>
            {book === "options" ? <OptionsPanel wide={wide} /> : (
            <ol className={wide ? "min-h-0 flex-1 overflow-y-auto" : "shrink-0"}>
              {loadingFilter && <li className="p-8 text-center text-[12px] text-faint">Loading…</li>}
              {!shown.length && !loadingFilter && src !== "all" && <li className="p-8 text-center text-[12px] text-faint">{src === "profit" ? "No profitable closed trades" : src === "loss" ? "No losing closed trades" : "Nothing here"} in the last {src === "profit" || src === "loss" ? secLabel(dialSec) : "30 days"}{src === "profit" || src === "loss" ? ". Drag the dial for a longer window." : "."}{effConv ? <> Only this tab is shown — <button onClick={() => setPick("all")} className="text-accent-2 hover:underline">show everything</button>.</> : null}</li>}
              {!shown.length && src === "all" && <li className="p-8 text-center text-[12px] text-faint">Waiting for activity… Bots, agents, auto trading, Tomo and your orders stream here the moment they think, decide or trade.</li>}
              {shown.map((i) => {
                const [I, cls] = KIND[i.kind] ?? KIND.state;
                const row = (
                  <div className="flex gap-2.5 border-b border-line/50 px-4 py-2.5 hover:bg-panel-2/50">
                    <I className={cx("mt-0.5 size-4 shrink-0", cls)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2 text-[11px]"><ItemHeader actor={i.actor} coin={i.coin} /><span className="num shrink-0 text-faint">{hms(i.at)}</span></div>
                      <div className="text-[12.5px] leading-snug">{i.title}
                        {pnlOf(i) !== undefined && (
                          <span className={cx("num ml-1.5 whitespace-nowrap rounded px-1 text-[10.5px] font-semibold", pnlOf(i)! >= 0 ? "bg-up/15 text-up" : "bg-down/15 text-down")}>
                            {i.pnl !== undefined ? `${i.pnl >= 0 ? "+" : "−"}$${Math.abs(i.pnl).toFixed(2)}` : ""}{i.pnl !== undefined && i.pnlPct !== undefined ? " · " : ""}{i.pnlPct !== undefined ? `${i.pnlPct >= 0 ? "+" : ""}${i.pnlPct.toFixed(2)}%` : ""}
                          </span>
                        )}
                      </div>
                      {i.body && <div className="line-clamp-2 text-[11px] text-muted">{i.body}</div>}
                      {i.eventId && <WhyLine eventId={i.eventId} />}
                    </div>
                  </div>
                );
                return <li key={i.id} onMouseEnter={(e) => setTip({ item: i, rect: e.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setTip(null)}>{i.link ? <Link href={i.link} onClick={() => setOpen(false)}>{row}</Link> : row}</li>;
              })}
            </ol>
            )}
            </div>
            {tip && <ExplainTip item={tip.item} rect={tip.rect} />}
          </aside>
        </div>
      )}
    </>
  );
}

/** Hover card next to an Activity message: a fuller, plain-language explanation of what happened and why. */
function ExplainTip({ item, rect }: { item: Item; rect: DOMRect }) {
  const e = explainActivity(item);
  const w = 300, left = Math.max(8, rect.left - w - 10);
  const top = Math.min(Math.max(8, rect.top), (typeof window !== "undefined" ? window.innerHeight : 800) - 220);
  return (
    <div className="pointer-events-none fixed z-[90] rounded-xl border border-line-2 bg-bg-2/95 p-3 text-[12px] shadow-2xl backdrop-blur" style={{ left, top, width: w }}>
      <div className="font-semibold leading-snug text-text">{e.headline}</div>
      {e.lines.map((l, k) => <p key={k} className="mt-1.5 leading-snug text-muted">{l}</p>)}
      <div className="mt-2 text-[10.5px] text-faint">{new Date(item.at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true })}</div>
    </div>
  );
}
