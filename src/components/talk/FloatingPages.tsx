"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CandlestickChart, PieChart, Sparkles, Bot, Settings, SlidersHorizontal, Lightbulb, Map as MapIcon, PiggyBank, Trash2, Cpu, ListChecks, Wand2, MessageSquare, Repeat, X, Minus, ExternalLink, Maximize2, Minimize2, Loader2, Plus, Rocket } from "lucide-react";
import { createPortal } from "react-dom";
import { Scaling } from "lucide-react";
import { JumpInPanel } from "@/components/JumpInPanel";
import { LiveFunds } from "@/components/LiveFunds";
import { JumpInChat } from "@/components/JumpInChat";
import { api, useApi } from "@/lib/api";
import { SkillsSection, AutonSection, TradesSection, PromptsSection } from "./EditAllSections";
import { cx, useToast } from "@/components/ui";
import { BotTradingSwitch } from "@/components/BotTradingSwitch";
import { TrainPanel } from "./TrainPanel";
import { GraduationCap } from "lucide-react";

export type FloatTab = "map" | "ewallets" | "trade" | "portfolio" | "agents" | "bots" | "auton" | "mimic" | "edit" | "advisor" | "settings" | "train" | "jumpin" | "activity";
const TABS: { id: FloatTab; label: string; icon: any; href?: string }[] = [
  { id: "jumpin", label: "Jump in", icon: Rocket },
  { id: "train", label: "Tomo", icon: Lightbulb },
  { id: "activity", label: "Activity", icon: ListChecks, href: "/activity" },
  { id: "map", label: "Map", icon: MapIcon, href: "/map" },
  { id: "trade", label: "Trade", icon: CandlestickChart, href: "/trade" },
  { id: "portfolio", label: "Portfolio", icon: PieChart, href: "/analytics" },
  { id: "bots", label: "Bots", icon: Bot, href: "/bots" },
  { id: "auton", label: "Auton", icon: Cpu },
  { id: "mimic", label: "Mimic", icon: Repeat, href: "/mimic" },
  { id: "edit", label: "Edit all", icon: SlidersHorizontal },
  { id: "advisor", label: "Tomo history", icon: GraduationCap, href: "/advisor" },
  { id: "ewallets", label: "E-wallets", icon: PiggyBank, href: "/e-wallets" },
  { id: "settings", label: "Settings", icon: Settings, href: "/settings" },
];
/** Open (or bring to the front) a floating window on any screen. `fresh` opens another window even if one is already showing that page. */
export const openFloat = (tab: FloatTab, fresh = false) => { try { window.dispatchEvent(new CustomEvent("merod-float", { detail: { tab, fresh } })); } catch { /* ignore */ } };

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

type Win = { id: number; tab: FloatTab; x: number; y: number; w: number; h: number; min: boolean; max: boolean; z: number };

/**
 * Floating windows on every screen (Talk and Classic): Jump in, Train, Map, Trade, Portfolio, Bots, Auton, Mimic, Edit all,
 * Tomo, E-wallets, Activity, Settings. Open as many as you like at once. Each window: drag the title bar to move it, drag
 * the corner to resize, "–" to minimize it to the dock at the bottom, the square to maximize / restore, "+" to open another
 * window, × to close. Click a window to bring it to the front. Positions are remembered per page.
 */
export function FloatingPages() {
  const [wins, setWins] = useState<Win[]>([]);
  const top = useRef(100);
  const nextId = useRef(1);
  const [embedded, setEmbedded] = useState(true);
  useEffect(() => { try { setEmbedded(window.self !== window.top || new URLSearchParams(location.search).get("embed") === "1"); } catch { setEmbedded(true); } }, []);

  const focus = (id: number) => setWins((ws) => ws.map((w) => (w.id === id ? { ...w, z: ++top.current, min: false } : w)));
  const patch = (id: number, p: Partial<Win>) => setWins((ws) => ws.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const close = (id: number) => setWins((ws) => ws.filter((w) => w.id !== id));
  const open = (tab: FloatTab, fresh = false) => setWins((ws) => {
    if (tab === "agents") tab = "bots";
    const have = ws.find((w) => w.tab === tab);
    if (have && !fresh) return ws.map((w) => (w.id === have.id ? { ...w, min: false, z: ++top.current } : w));
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(tab === "jumpin" ? 980 : 860, vw - 24), h = Math.min(Math.round(vh * 0.8), 780);
    const saved = load<{ x: number; y: number; w: number; h: number } | null>(`merod-win-${tab}`, null);
    const k = ws.length;
    const base = saved && !have ? saved : { x: Math.max(12, vw - w - 24 - k * 28), y: 64 + k * 28, w, h };
    return [...ws, { id: nextId.current++, tab, ...base, x: Math.min(Math.max(0, base.x), vw - 160), y: Math.min(Math.max(0, base.y), vh - 60), min: false, max: false, z: ++top.current }];
  });

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      const { tab, fresh } = typeof d === "string" ? { tab: d as FloatTab, fresh: false } : (d as { tab: FloatTab; fresh?: boolean });
      open(tab, !!fresh);
    };
    window.addEventListener("merod-float", on);
    return () => window.removeEventListener("merod-float", on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (embedded || typeof document === "undefined") return null;
  const minimized = wins.filter((w) => w.min);
  return createPortal(
    <>
      {wins.filter((w) => !w.min).map((w) => (
        <FloatWindow key={w.id} win={w} onFocus={() => focus(w.id)} onPatch={(p) => patch(w.id, p)} onClose={() => close(w.id)} onOpen={(t) => open(t, true)} />
      ))}
      {minimized.length > 0 && (
        <div className="fixed bottom-3 left-1/2 flex max-w-[calc(100vw-120px)] -translate-x-1/2 flex-wrap justify-center gap-1.5" style={{ zIndex: 5000 }}>
          {minimized.map((w) => { const t = TABS.find((x) => x.id === w.tab)!; return (
            <span key={w.id} className="flex items-center rounded-full border border-accent/50 bg-panel shadow-2xl">
              <button onClick={() => focus(w.id)} className="flex items-center gap-1.5 py-1.5 pl-3 pr-1.5 text-[12px] font-semibold hover:text-accent-2" title={`Restore ${t.label}`}><t.icon className="size-3.5 text-accent-2" />{t.label}<Maximize2 className="size-3 text-faint" /></button>
              <button onClick={() => close(w.id)} className="py-1.5 pl-0.5 pr-2.5 text-faint hover:text-text" aria-label={`Close ${t.label}`}><X className="size-3" /></button>
            </span>
          ); })}
        </div>
      )}
    </>, document.body);
}

/** One floating window. */
function FloatWindow({ win, onFocus, onPatch, onClose, onOpen }: { win: Win; onFocus: () => void; onPatch: (p: Partial<Win>) => void; onClose: () => void; onOpen: (t: FloatTab) => void }) {
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);
  const [sizeMenu, setSizeMenu] = useState(false);
  const [seen, setSeen] = useState<Set<FloatTab>>(new Set([win.tab]));
  const MIN_W = 340, MIN_H = 240;
  /** Set position/size (kept on screen) and remember it for this kind of window. */
  const place = (p: { x: number; y: number; w: number; h: number }) => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.round(Math.min(Math.max(MIN_W, p.w), vw - 8)), h = Math.round(Math.min(Math.max(MIN_H, p.h), vh - 8));
    const x = Math.round(Math.min(Math.max(0, p.x), vw - w)), y = Math.round(Math.min(Math.max(0, p.y), vh - h));
    onPatch({ x, y, w, h, max: false });
    save(`merod-win-${win.tab}`, { x, y, w, h });
  };
  const preset = (k: "s" | "m" | "l" | "left" | "right" | "top" | "bottom" | "center") => {
    const vw = window.innerWidth, vh = window.innerHeight, g = 8;
    const sz = { s: [480, 380], m: [760, 560], l: [1120, 780] } as const;
    if (k === "left") return place({ x: g, y: g, w: vw / 2 - g * 1.5, h: vh - g * 2 });
    if (k === "right") return place({ x: vw / 2 + g / 2, y: g, w: vw / 2 - g * 1.5, h: vh - g * 2 });
    if (k === "top") return place({ x: g, y: g, w: vw - g * 2, h: vh / 2 - g * 1.5 });
    if (k === "bottom") return place({ x: g, y: vh / 2 + g / 2, w: vw - g * 2, h: vh / 2 - g * 1.5 });
    if (k === "center") return place({ x: (vw - win.w) / 2, y: (vh - win.h) / 2, w: win.w, h: win.h });
    const [w, h] = sz[k];
    place({ x: win.x + win.w - w > 0 ? win.x : 8, y: win.y, w, h });
  };
  const [cw, setCw] = useState(String(win.w)), [ch, setCh] = useState(String(win.h));
  useEffect(() => { setCw(String(Math.round(win.w))); setCh(String(Math.round(win.h))); }, [win.w, win.h]);
  // Resize from any edge or corner.
  const rs = useRef<{ edge: string; sx: number; sy: number; x: number; y: number; w: number; h: number } | null>(null);
  const startResize = (edge: string) => (e: React.PointerEvent) => {
    if (win.max) return;
    e.preventDefault(); e.stopPropagation();
    rs.current = { edge, sx: e.clientX, sy: e.clientY, x: win.x, y: win.y, w: win.w, h: win.h };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveResize = (e: React.PointerEvent) => {
    const r = rs.current; if (!r) return;
    const dx = e.clientX - r.sx, dy = e.clientY - r.sy;
    let { x, y, w, h } = r;
    if (r.edge.includes("e")) w = r.w + dx;
    if (r.edge.includes("s")) h = r.h + dy;
    if (r.edge.includes("w")) { w = r.w - dx; x = r.x + Math.min(dx, r.w - MIN_W); }
    if (r.edge.includes("n")) { h = r.h - dy; y = r.y + Math.min(dy, r.h - MIN_H); }
    onPatch({ x: Math.max(0, x), y: Math.max(0, y), w: Math.max(MIN_W, w), h: Math.max(MIN_H, h) });
  };
  const endResize = () => { if (rs.current) save(`merod-win-${win.tab}`, { x: win.x, y: win.y, w: win.w, h: win.h }); rs.current = null; };
  const edge = (cls: string, e: string, cursor: string) => (
    <div onPointerDown={startResize(e)} onPointerMove={moveResize} onPointerUp={endResize} className={cx("absolute z-20", cls)} style={{ cursor }} aria-hidden />
  );
  const cur = TABS.find((t) => t.id === win.tab)!;
  // Remember the size after a corner resize (not while maximized).
  useEffect(() => {
    const el = box.current;
    if (!el || win.max) return;
    const ro = new ResizeObserver(() => { const w = el.offsetWidth, h = el.offsetHeight; if (Math.abs(w - win.w) > 2 || Math.abs(h - win.h) > 2) { onPatch({ w, h }); save(`merod-win-${win.tab}`, { x: win.x, y: win.y, w, h }); } });
    ro.observe(el); return () => ro.disconnect();
  }, [win.max, win.x, win.y, win.w, win.h, win.tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const style: React.CSSProperties = win.max
    ? { left: 8, top: 8, width: "calc(100vw - 16px)", height: "calc(100dvh - 16px)", zIndex: 60 + win.z }
    : { left: win.x, top: win.y, width: win.w, height: win.h, zIndex: 60 + win.z, minWidth: MIN_W, minHeight: MIN_H, maxWidth: "calc(100vw - 8px)", maxHeight: "calc(100dvh - 8px)" };
  return (
    <div ref={box} onPointerDownCapture={onFocus} className="fixed flex flex-col overflow-hidden rounded-2xl border border-line-2 bg-bg-2 shadow-[0_20px_70px_rgba(0,0,0,.6)]" style={style}>
      {!win.max && <>
        {edge("inset-x-3 top-0 h-2", "n", "ns-resize")}{edge("inset-x-3 bottom-0 h-2", "s", "ns-resize")}
        {edge("inset-y-3 left-0 w-2", "w", "ew-resize")}{edge("inset-y-3 right-0 w-2", "e", "ew-resize")}
        {edge("left-0 top-0 size-3", "nw", "nwse-resize")}{edge("right-0 top-0 size-3", "ne", "nesw-resize")}
        {edge("bottom-0 left-0 size-3", "sw", "nesw-resize")}{edge("bottom-0 right-0 size-4", "se", "nwse-resize")}
      </>}
      <div className="flex cursor-move select-none items-center gap-1 border-b border-line bg-panel/80 px-2 py-1.5"
        onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button,a,select")) onPatch({ max: !win.max }); }}
        onPointerDown={(e) => { if (win.max || (e.target as HTMLElement).closest("button,a,select")) return; drag.current = { dx: e.clientX - win.x, dy: e.clientY - win.y }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (!drag.current) return; onPatch({ x: Math.min(window.innerWidth - 120, Math.max(-win.w + 160, e.clientX - drag.current.dx)), y: Math.min(window.innerHeight - 40, Math.max(0, e.clientY - drag.current.dy)) }); }}
        onPointerUp={() => { if (drag.current) save(`merod-win-${win.tab}`, { x: win.x, y: win.y, w: win.w, h: win.h }); drag.current = null; }}>
        <cur.icon className="ml-1 size-3.5 shrink-0 text-accent-2" />
        <select value={win.tab} onChange={(e) => { const t = e.target.value as FloatTab; setSeen((s) => new Set(s).add(t)); onPatch({ tab: t }); }}
          className="min-w-0 max-w-[45%] cursor-pointer bg-transparent text-[12.5px] font-semibold text-text outline-none" title="Switch what this window shows">
          {TABS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <div className="flex-1" />
        <div className="relative">
          <button onClick={() => setMenu((m) => !m)} className="rounded-md p-1.5 text-faint hover:text-text" title="Open another window" aria-label="Open another window"><Plus className="size-3.5" /></button>
          {menu && (
            <div className="absolute right-0 top-8 z-10 w-44 rounded-xl border border-line bg-panel p-1 shadow-2xl" onMouseLeave={() => setMenu(false)}>
              {TABS.map((t) => <button key={t.id} onClick={() => { setMenu(false); onOpen(t.id); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-muted hover:bg-panel-2 hover:text-text"><t.icon className="size-3.5" />{t.label}</button>)}
            </div>
          )}
        </div>
        <div className="relative">
          <button onClick={() => setSizeMenu((m) => !m)} className="rounded-md p-1.5 text-faint hover:text-text" title="Window size" aria-label="Window size"><Scaling className="size-3.5" /></button>
          {sizeMenu && (
            <div className="absolute right-0 top-8 z-30 w-56 rounded-xl border border-line bg-panel p-2 text-[12px] shadow-2xl" onMouseLeave={() => setSizeMenu(false)}>
              <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-faint">Size</div>
              <div className="grid grid-cols-3 gap-1">
                {([["s", "Small"], ["m", "Medium"], ["l", "Large"], ["left", "Left half"], ["right", "Right half"], ["center", "Center"], ["top", "Top half"], ["bottom", "Bottom half"]] as const).map(([k, label]) => (
                  <button key={k} onClick={() => { preset(k); setSizeMenu(false); }} className="rounded-md border border-line px-1.5 py-1 text-[11px] text-muted hover:border-accent/50 hover:text-text">{label}</button>
                ))}
                <button onClick={() => { onPatch({ max: true }); setSizeMenu(false); }} className="rounded-md border border-line px-1.5 py-1 text-[11px] text-muted hover:border-accent/50 hover:text-text">Full screen</button>
              </div>
              <div className="mb-1 mt-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">Exact size (pixels)</div>
              <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); place({ x: win.x, y: win.y, w: Number(cw) || win.w, h: Number(ch) || win.h }); setSizeMenu(false); }}>
                <input value={cw} onChange={(e) => setCw(e.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Width" className="w-16 rounded-md border border-line bg-bg px-1.5 py-1 text-right text-[12px] outline-none focus:border-accent/60" />
                <span className="text-faint">×</span>
                <input value={ch} onChange={(e) => setCh(e.target.value.replace(/\D/g, ""))} inputMode="numeric" aria-label="Height" className="w-16 rounded-md border border-line bg-bg px-1.5 py-1 text-right text-[12px] outline-none focus:border-accent/60" />
                <button type="submit" className="ml-auto rounded-md bg-accent px-2 py-1 text-[11px] font-semibold text-bg">Set</button>
              </form>
              <p className="mt-1.5 text-[10.5px] text-faint">You can also drag any edge or corner. Each kind of window reopens at the size you last used.</p>
            </div>
          )}
        </div>
        {cur.href && <a href={cur.href} className="rounded-md p-1.5 text-faint hover:text-text" title="Open as a full page"><ExternalLink className="size-3.5" /></a>}
        <button onClick={() => onPatch({ min: true })} className="rounded-md p-1.5 text-faint hover:text-text" title="Minimize (to the dock at the bottom)" aria-label="Minimize"><Minus className="size-3.5" /></button>
        <button onClick={() => onPatch({ max: !win.max })} className="rounded-md p-1.5 text-faint hover:text-text" title={win.max ? "Restore size" : "Maximize"} aria-label={win.max ? "Restore" : "Maximize"}>{win.max ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}</button>
        <button onClick={onClose} className="rounded-md p-1.5 text-faint hover:text-down" title="Close" aria-label="Close"><X className="size-3.5" /></button>
      </div>
      <div className="relative min-h-0 flex-1">
        {win.tab === "edit" && <EditAll />}
        {win.tab === "train" && <TrainPanel />}
        {win.tab === "auton" && <div className="h-full overflow-y-auto"><AutonSection /></div>}
        {win.tab === "jumpin" && (
          <div className="h-full space-y-3 overflow-y-auto p-3">
            <LiveFunds />
            <JumpInPanel className="bg-bg-2" />
            <JumpInChat />
            <p className="text-center text-[11px] text-muted">You can also type “jump in” in any chat. Everything Jump in does shows in Activity → Jump in.</p>
          </div>
        )}
        {TABS.filter((t) => t.href && (seen.has(t.id) || win.tab === t.id)).map((t) => (
          <iframe key={t.id} src={`${t.href}?embed=1`} title={t.label} allow="microphone; clipboard-write"
            className={cx("absolute inset-0 h-full w-full border-0 bg-bg", win.tab === t.id ? "block" : "hidden")} />
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────── Edit all bots / agents at once ───────────────────────── */
type Row = { kind: "bot" | "agent"; id: string; name: string; status: string; detail: string; pnl: number | null; amountUsd: number | null; stopLossPct: number | null; takeProfitPct: number | null; dipPct: number | null; capitalUsd: number | null; supports: Record<string, boolean> };
const fmt$ = (n: number | null) => (n == null ? "—" : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const fmtP = (n: number | null) => (n == null || n === 0 ? "—" : `${n}%`);
const inp = "w-full rounded-md border border-line bg-bg px-2 py-1 text-[12px] outline-none focus:border-accent/60";

export function BulkEditor() {
  const toast = useToast();
  const { data, refresh } = useApi<{ items: Row[] }>("/api/bots/bulk", { refreshMs: 20_000 });
  const [filter, setFilter] = useState<"all" | "bot" | "agent" | "running">("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [f, setF] = useState({ amountMode: "set", amount: "", sl: "", tp: "", dip: "", capMode: "set", cap: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string[] | null>(null);
  const rows = useMemo(() => (data?.items ?? []).filter((r) => filter === "all" || (filter === "running" ? r.status === "running" : r.kind === filter)), [data, filter]);
  const allOn = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const chosen = (data?.items ?? []).filter((r) => sel.has(r.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  function buildEdit() {
    const e: Record<string, number> = {};
    const n = (v: string) => (v.trim() === "" ? null : Number(v));
    const a = n(f.amount);
    if (a != null && Number.isFinite(a)) { if (f.amountMode === "set") e.amountUsd = a; else if (f.amountMode === "add") e.amountAdd = a; else e.amountMult = 1 + a / 100; }
    for (const [k, v] of [["stopLossPct", f.sl], ["takeProfitPct", f.tp], ["dipPct", f.dip]] as const) { const x = n(v); if (x != null && Number.isFinite(x)) e[k] = Math.abs(x); }
    const c = n(f.cap);
    if (c != null && Number.isFinite(c)) { if (f.capMode === "set") e.capitalUsd = c; else if (f.capMode === "add") e.capitalAdd = c; else e.capitalMult = 1 + c / 100; }
    return e;
  }
  async function run(kind: "edit" | "pause" | "resume" | "delete") {
    if (!chosen.length) return toast("Tick the bots and agents to change first (or the box at the top for all)", "down");
    const edit = kind === "edit" ? buildEdit() : {};
    if (kind === "edit" && !Object.keys(edit).length) return toast("Fill in at least one setting to change", "down");
    if (kind === "delete" && !confirm(`Delete ${chosen.length} bot${chosen.length === 1 ? "" : "s"}/agent${chosen.length === 1 ? "" : "s"}? Bots stop and are removed, agents are archived. Past trades stay in your history.`)) return;
    setBusy(kind); setResult(null);
    try {
      const r = await api("/api/bots/bulk", { method: "POST", json: { targets: chosen.map((x) => ({ kind: x.kind, id: x.id })), edit, ...(kind !== "edit" ? { status: kind } : {}) } });
      setResult(r.lines); toast(`Updated ${r.updated} bot${r.updated === 1 ? "" : "s"}/agent${r.updated === 1 ? "" : "s"}`, "up");
      if (kind === "edit") setF((x) => ({ ...x, amount: "", sl: "", tp: "", dip: "", cap: "" }));
      await refresh();
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2 text-[12px]">
        <span className="font-semibold">Edit all bots at once</span>
        <span className="text-faint">· {chosen.length} selected</span>
        <div className="ml-auto flex gap-0.5">
          {(["all", "running"] as const).map((k) => <button key={k} onClick={() => setFilter(k)} className={cx("rounded-md px-2 py-0.5", filter === k ? "bg-accent/20 text-accent-2" : "text-muted hover:text-text")}>{k === "all" ? "All bots" : "Running"}</button>)}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {!data ? <div className="flex items-center gap-2 p-4 text-[12px] text-muted"><Loader2 className="size-4 animate-spin" />Loading…</div> : !rows.length ? <div className="p-4 text-[12.5px] text-muted">No {filter === "all" ? "bots or agents" : filter === "running" ? "running bots or agents" : `${filter}s`} yet. Create one from the prompt box, e.g. “create a bot that buys SOL dips of 3%”.</div> : (
          <table className="w-full text-left text-[12px]">
            <thead className="sticky top-0 bg-bg-2 text-[10.5px] uppercase tracking-wide text-faint">
              <tr>
                <th className="w-8 px-3 py-1.5"><input type="checkbox" checked={allOn} onChange={() => setSel((s) => { const n = new Set(s); rows.forEach((r) => (allOn ? n.delete(r.id) : n.add(r.id))); return n; })} aria-label="Select all" /></th>
                <th className="py-1.5">Name</th><th>Status</th><th className="text-right">$/trade</th><th className="text-right">Stop</th><th className="text-right">Target</th><th className="text-right">Dip</th><th className="text-right">Capital</th><th className="px-3 text-right">P&L</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => toggle(r.id)} className={cx("cursor-pointer border-t border-line/60 hover:bg-panel-2/60", sel.has(r.id) && "bg-accent/5")}>
                  <td className="px-3 py-1.5"><input type="checkbox" checked={sel.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} /></td>
                  <td className="py-1.5"><div className="flex items-center gap-1.5"><span className={cx("rounded px-1 text-[9.5px] font-bold uppercase", r.kind === "bot" ? "bg-sky-400/15 text-sky-300" : "bg-violet-400/15 text-violet-300")}>{r.kind}</span><span className="font-medium">{r.name}</span></div><div className="pl-0.5 text-[10.5px] text-faint">{r.detail}</div></td>
                  <td><span className={cx("text-[11px]", r.status === "running" ? "text-up" : r.status === "error" || r.status === "risk_blocked" ? "text-down" : "text-muted")}>{r.status.replace("_", " ")}</span></td>
                  <td className="num text-right">{r.supports.amountUsd ? fmt$(r.amountUsd) : <span className="text-faint">n/a</span>}</td>
                  <td className="num text-right">{r.supports.stopLossPct ? fmtP(r.stopLossPct) : <span className="text-faint">n/a</span>}</td>
                  <td className="num text-right">{r.supports.takeProfitPct ? fmtP(r.takeProfitPct) : <span className="text-faint">n/a</span>}</td>
                  <td className="num text-right">{r.supports.dipPct ? fmtP(r.dipPct) : <span className="text-faint">n/a</span>}</td>
                  <td className="num text-right">{r.kind === "agent" ? fmt$(r.capitalUsd) : <span className="text-faint">—</span>}</td>
                  <td className={cx("num px-3 text-right", (r.pnl ?? 0) > 0 ? "text-up" : (r.pnl ?? 0) < 0 ? "text-down" : "text-muted")}>{r.pnl == null ? "—" : `${r.pnl >= 0 ? "+" : "-"}$${Math.abs(r.pnl).toFixed(2)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="border-t border-line bg-panel/60 p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <label className="text-[10.5px] text-muted">$ per trade
            <div className="mt-0.5 flex gap-1"><select value={f.amountMode} onChange={(e) => setF({ ...f, amountMode: e.target.value })} className="rounded-md border border-line bg-bg px-1 text-[11px]"><option value="set">set $</option><option value="add">+/− $</option><option value="pct">+/− %</option></select><input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} inputMode="decimal" placeholder={f.amountMode === "set" ? "35" : f.amountMode === "add" ? "5 or -5" : "20 or -20"} className={inp} /></div>
          </label>
          <label className="text-[10.5px] text-muted">Stop-loss %<input value={f.sl} onChange={(e) => setF({ ...f, sl: e.target.value })} inputMode="decimal" placeholder="8 (0 = none)" className={cx(inp, "mt-0.5")} /></label>
          <label className="text-[10.5px] text-muted">Take-profit %<input value={f.tp} onChange={(e) => setF({ ...f, tp: e.target.value })} inputMode="decimal" placeholder="12 (0 = none)" className={cx(inp, "mt-0.5")} /></label>
          <label className="text-[10.5px] text-muted">Buy on dip %<input value={f.dip} onChange={(e) => setF({ ...f, dip: e.target.value })} inputMode="decimal" placeholder="3" className={cx(inp, "mt-0.5")} /></label>
          <label className="text-[10.5px] text-muted">Agent capital
            <div className="mt-0.5 flex gap-1"><select value={f.capMode} onChange={(e) => setF({ ...f, capMode: e.target.value })} className="rounded-md border border-line bg-bg px-1 text-[11px]"><option value="set">set $</option><option value="add">+/− $</option><option value="pct">+/− %</option></select><input value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} inputMode="decimal" placeholder="5000" className={inp} /></div>
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button onClick={() => run("edit")} disabled={!!busy} className="rounded-lg bg-grad px-3 py-1.5 text-[12.5px] font-semibold text-bg disabled:opacity-60">{busy === "edit" ? "Applying…" : `Apply to ${chosen.length || "selected"}`}</button>
          <button onClick={() => run("resume")} disabled={!!busy} className="rounded-lg border border-up/40 px-3 py-1.5 text-[12.5px] text-up hover:bg-up/10 disabled:opacity-60">{busy === "resume" ? "…" : "Turn on"}</button>
          <button onClick={() => run("pause")} disabled={!!busy} className="rounded-lg border border-down/40 px-3 py-1.5 text-[12.5px] text-down hover:bg-down/10 disabled:opacity-60">{busy === "pause" ? "…" : "Turn off"}</button>
          <button onClick={() => run("delete")} disabled={!!busy} className="inline-flex items-center gap-1 rounded-lg border border-down/60 bg-down/10 px-3 py-1.5 text-[12.5px] text-down hover:bg-down/20 disabled:opacity-60"><Trash2 className="size-3.5" />{busy === "delete" ? "…" : "Delete"}</button>
          <span className="text-[10.5px] text-faint">Empty boxes stay as they are. Settings a bot's strategy doesn't use are skipped and listed.</span>
        </div>
        {result && <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-2 font-sans text-[11.5px] leading-relaxed text-muted">{result.join("\n")}</pre>}
      </div>
    </div>
  );
}

/** Edit all: one place to change everything at once — bots, skills & points, Auton, trades and prompts. */
function EditAll() {
  const [sec, setSec] = useState<"bots" | "skills" | "auton" | "trades" | "prompts">("bots");
  const SECS = [["bots", "Bots", Bot], ["skills", "Skills & points", Wand2], ["auton", "Auton", Cpu], ["trades", "Trades", ListChecks], ["prompts", "Prompts", MessageSquare]] as const;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-line bg-panel/40 px-2 py-1">
        {SECS.map(([k, l, I]) => (
          <button key={k} onClick={() => setSec(k)} className={cx("flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[12px]", sec === k ? "bg-accent/15 text-text" : "text-muted hover:text-text")}><I className="size-3.5" />{l}</button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {sec === "bots" && <div className="flex items-center gap-2 border-b border-line px-3 py-2"><BotTradingSwitch compact /><span className="text-[11px] text-faint">Master switch for every bot, AI bot, Auton and auto switch. Each bot below keeps its own on/off.</span></div>}
        {sec === "bots" && <BulkEditor />}
        {sec === "skills" && <SkillsSection />}
        {sec === "auton" && <AutonSection />}
        {sec === "trades" && <TradesSection />}
        {sec === "prompts" && <PromptsSection />}
      </div>
    </div>
  );
}
