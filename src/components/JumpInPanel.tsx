"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Rocket, AlertTriangle, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

type Item = { key: string; kind: "bot" | "agent" | "auton" | "auto"; id: string | null; accountId?: string | null; mode?: "replace" | "copy"; name: string; include: boolean; market: "crypto" | "stock" | "mixed"; paperPnl7d: number; sells7d: number; wins7d: number; coinsNow: number; budgetUsd: number; perTradeUsd: number; coins: number; takeProfitPct: number | null; stopLossPct: number | null };
type Plan = { items: Item[]; totalUsd: number; keepPaper: boolean };
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/**
 * Jump in: paper strategies → real money. Every number is editable (budget, $ per trade, coins, % per loop, stop-loss),
 * "What real money needs" lists anything missing with a link to fix it, and going live needs your 2FA code.
 * Used under a chat reply (prefilled from your answers) and on the Map.
 */
export function JumpInPanel({ initial, className }: { initial?: Plan; className?: string }) {
  const toast = useToast();
  const [plan, setPlan] = useState<Plan | null>(initial ?? null);
  const [rd, setRd] = useState<any>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ done: string[]; skipped: string[] } | null>(null);
  const [totalText, setTotalText] = useState(initial?.totalUsd ? String(initial.totalUsd) : "");
  // Most profitable first (by paper profit from sold trades, last 7 days); filters show only the winners.
  const [sort, setSort] = useState<"best" | "worst" | "winrate" | "trades">("best");
  const [profitOnly, setProfitOnly] = useState(false);
  // Long lists (Auton can make hundreds of bots) render 40 rows at a time so the page stays responsive.
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    api<any>("/api/real-money/status").then(setRd).catch(() => {});
    if (!initial) api<any>("/api/jump-in").then((r) => setPlan(r.plan)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!plan) return <div className={cx("text-[12px] text-faint", className)}>Loading your paper strategies…</div>;
  const set = (key: string, patch: Partial<Item>) => setPlan((p) => p && ({ ...p, items: p.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) }));
  const inc = plan.items.filter((i) => i.include);
  const winRate = (i: Item) => (i.sells7d ? i.wins7d / i.sells7d : -1);
  const ranked = [...plan.items].sort((a, b) => b.paperPnl7d - a.paperPnl7d || winRate(b) - winRate(a));
  const rankOf = new Map(ranked.map((i, n) => [i.key, n + 1]));
  const shown = [...plan.items]
    .filter((i) => !profitOnly || i.paperPnl7d > 0)
    .sort((a, b) => sort === "best" ? b.paperPnl7d - a.paperPnl7d || winRate(b) - winRate(a) : sort === "worst" ? a.paperPnl7d - b.paperPnl7d : sort === "winrate" ? winRate(b) - winRate(a) || b.paperPnl7d - a.paperPnl7d : b.sells7d - a.sells7d);
  /** Tick only the top N most profitable (or only the profitable ones when n is 0). */
  const pickTop = (n: number) => setPlan((p) => p && ({ ...p, items: p.items.map((i) => ({ ...i, include: n ? (rankOf.get(i.key) ?? 999) <= n && i.paperPnl7d > 0 : i.paperPnl7d > 0 })) }));
  const total = inc.reduce((s, i) => s + (Number(i.budgetUsd) || 0), 0);
  const spread = (t: number) => setPlan((p) => p && ({ ...p, totalUsd: t, items: p.items.map((i) => {
    if (!i.include) return i;
    const each = inc.length ? t / inc.length : 0;
    return { ...i, budgetUsd: Math.round(each * 100) / 100, perTradeUsd: i.kind === "bot" ? Math.max(1, Math.round((each / Math.max(1, i.coins)) * 100) / 100) : i.kind === "auto" ? Math.max(1, Math.round(each / 5 * 100) / 100) : i.perTradeUsd };
  }) }));
  const blockers: string[] = [...(rd?.blockers ?? []).map((b: any) => b.text)];
  const marketIssue = (m: Item["market"]) => rd?.markets?.[m] as string | null;
  async function go() {
    setBusy(true);
    try { const r: any = await api("/api/jump-in", { method: "POST", json: { plan: { ...plan, totalUsd: total }, code } }); setResult(r); toast(r.done.length ? `Live with real money: ${r.done.length} strateg${r.done.length === 1 ? "y" : "ies"}` : "Nothing went live", r.done.length ? "up" : "down"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  const num = "w-20 rounded-md border border-line bg-bg-2 px-1.5 py-0.5 text-right text-[12px] num outline-none focus:border-accent/60";
  const numFull = num.replace("w-20", "w-full min-w-0");
  return (
    <div className={cx("rounded-xl border border-warn/40 bg-bg-2 p-3 text-[12.5px] text-text shadow-2xl", className)} style={{ backgroundColor: "var(--bg-2)" }}>
      <div className="flex items-center gap-2 font-semibold"><Rocket className="size-4 text-warn" /> Jump in · paper → 💵 real money</div>
      <p className="mt-1 text-[11.5px] text-muted">Every bot and AI that trades on paper is listed. For each one, choose whether it goes real, how much real money it gets, which real account it uses, and whether the bot itself switches to real (replace) or a real copy runs next to the paper one. Then confirm with 2FA. Paper results don&apos;t guarantee real ones: real fills can be worse, especially on small coins.</p>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5">Total real money <input inputMode="decimal" className={num} value={totalText} placeholder="500" onChange={(e) => { setTotalText(e.target.value); spread(Number(e.target.value.replace(/[$,]/g, "")) || 0); }} /></label>
        <span className="text-[11px] text-faint">split evenly across the ticked strategies (you can edit each below)</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <span className="text-faint">Sort</span>
        {([["best", "🏆 Most profitable"], ["worst", "Least profitable"], ["winrate", "Best win rate"], ["trades", "Most trades"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setSort(k)} className={cx("rounded-md border px-2 py-0.5", sort === k ? "border-accent/60 bg-accent-soft text-accent-2" : "border-line text-muted hover:text-text")}>{l}</button>
        ))}
        <span className="ml-2 text-faint">Filter</span>
        <button onClick={() => setProfitOnly((v) => !v)} className={cx("rounded-md border px-2 py-0.5", profitOnly ? "border-up/60 bg-up/10 text-up" : "border-line text-muted hover:text-text")}>Profitable only</button>
        <span className="ml-2 text-faint">Use</span>
        {[3, 5, 10].map((n) => <button key={n} onClick={() => pickTop(n)} className="rounded-md border border-line px-2 py-0.5 text-muted hover:text-text" title={`Tick only the ${n} most profitable`}>Top {n}</button>)}
        <button onClick={() => pickTop(0)} className="rounded-md border border-line px-2 py-0.5 text-muted hover:text-text" title="Tick every strategy that made money on paper">All profitable</button>
        <button onClick={() => setPlan((p) => p && ({ ...p, items: p.items.map((i) => ({ ...i, include: true })) }))} className="rounded-md border border-line px-2 py-0.5 text-muted hover:text-text">All</button>
      </div>
      {/* Rows that wrap to fit any screen (no sideways scrolling): name + paper result on top, settings underneath. */}
      <div className="mt-2 space-y-1.5 text-[12px]">
        {!shown.length && <div className="py-3 text-center text-[12px] text-faint">Nothing made money on paper in the last 7 days. Turn off “Profitable only” to see everything.</div>}
        {shown.slice(0, limit).map((i) => {
          const issue = marketIssue(i.market);
          const field = (label: string, el: React.ReactNode, title?: string) => (
            <label className="flex min-w-0 flex-col gap-0.5" title={title}><span className="text-[10px] text-faint">{label}</span>{el}</label>
          );
          const dash = <span className="py-0.5 text-[11px] text-faint">—</span>;
          return (
            <div key={i.key} className={cx("rounded-lg border border-line bg-bg-2/40 px-2.5 py-2", !i.include && "opacity-50")}>
              <div className="flex min-w-0 items-start gap-2">
                <input type="checkbox" className="mt-1 shrink-0" checked={i.include} onChange={(e) => set(i.key, { include: e.target.checked })} aria-label={`Include ${i.name}`} />
                <span className="num mt-0.5 w-6 shrink-0 text-[11px] text-faint" title="Rank by paper profit (1 = most profitable)">{(() => { const r = rankOf.get(i.key)!; return r === 1 ? "🥇" : r === 2 ? "🥈" : r === 3 ? "🥉" : `#${r}`; })()}</span>
                <div className="min-w-0 flex-1">
                  <div className="break-words font-medium">{i.name}</div>
                  <div className="text-[10.5px] text-faint">{i.market === "stock" ? "stocks" : i.market === "crypto" ? "crypto" : "crypto + stocks"}{issue && i.include ? <span className="text-warn"> · {issue}</span> : null}</div>
                </div>
                <div className={cx("num shrink-0 text-right", i.paperPnl7d > 0 ? "text-up" : i.paperPnl7d < 0 ? "text-down" : "text-muted")} title="Paper profit from sold trades, last 7 days">
                  {i.sells7d ? <><div className="text-[10px] font-medium uppercase tracking-wide text-faint">Profit (sold) · 7d paper</div><div className="font-semibold">{i.paperPnl7d >= 0 ? "+" : "−"}{money(Math.abs(i.paperPnl7d))}</div><div className="text-[10.5px] opacity-80">{i.wins7d}/{i.sells7d} sales won · coins held not counted</div></> : <><div className="text-[10px] font-medium uppercase tracking-wide text-faint">Profit (sold) · 7d paper</div><span className="text-[11px]">no sales yet</span></>}
                </div>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1.5 pl-8 sm:grid-cols-4 lg:grid-cols-7">
                {field("Real $", <input inputMode="decimal" className={numFull} value={i.budgetUsd || ""} onChange={(e) => set(i.key, { budgetUsd: Number(e.target.value) || 0 })} />)}
                {field("Real account", i.kind === "auton" ? <span className="py-0.5 text-[11px] text-faint">your real accounts</span> : (() => {
                  const opts = (rd?.accounts ?? []).filter((a: any) => i.market === "mixed" || a.market === i.market);
                  return opts.length ? (
                    <select value={i.accountId ?? ""} onChange={(e) => set(i.key, { accountId: e.target.value || null })} className="w-full min-w-0 rounded-md border border-line bg-bg-2 px-1 py-0.5 text-[11.5px]">
                      <option value="">Auto (best match)</option>
                      {opts.map((a: any) => <option key={a.id} value={a.id}>{a.label} · {a.market}</option>)}
                    </select>
                  ) : <span className="py-0.5 text-[11px] text-warn">none connected</span>;
                })(), "Which real account this one trades from")}
                {field("Paper version", i.kind === "bot" ? (
                  <select value={i.mode ?? "replace"} onChange={(e) => set(i.key, { mode: e.target.value as "replace" | "copy" })} className="w-full min-w-0 rounded-md border border-line bg-bg-2 px-1 py-0.5 text-[11.5px]">
                    <option value="replace">Replace (bot goes real)</option><option value="copy">Copy (keep paper too)</option>
                  </select>
                ) : <span className="py-0.5 text-[11px] text-faint">switches to real</span>, "Replace: this bot itself switches to real money. Copy: a real copy runs and the paper bot keeps going.")}
                {field("$ / trade", i.kind === "auton" || i.kind === "agent" ? <span className="py-0.5 text-[11px] text-faint">Auton decides</span> : <input inputMode="decimal" className={numFull} value={i.perTradeUsd || ""} onChange={(e) => set(i.key, { perTradeUsd: Number(e.target.value) || 0 })} />)}
                {field("Coins", i.kind === "bot" ? <input inputMode="numeric" className={numFull} value={i.coins || ""} onChange={(e) => set(i.key, { coins: Math.max(1, Math.min(i.coinsNow || 1, Number(e.target.value) || 1)) })} /> : dash, i.kind === "bot" ? `Up to ${i.coinsNow} (the coins this bot trades now)` : undefined)}
                {field("% per loop", i.kind === "auton" || i.kind === "agent" ? dash : <input inputMode="decimal" className={numFull} value={i.takeProfitPct ?? ""} onChange={(e) => set(i.key, { takeProfitPct: e.target.value === "" ? null : Number(e.target.value) })} />, "Sell when up this much")}
                {field("Stop-loss %", i.kind === "auton" || i.kind === "agent" ? dash : <input inputMode="decimal" className={numFull} value={i.stopLossPct ?? ""} onChange={(e) => set(i.key, { stopLossPct: e.target.value === "" ? null : Number(e.target.value) })} />, "Sell if down this much")}
              </div>
            </div>
          );
        })}
        {shown.length > limit && (
          <div className="py-2 text-center">
            <button onClick={() => setLimit((n) => n + 40)} className="rounded-md border border-line px-3 py-1 text-[12px] text-muted hover:text-text">Show 40 more ({shown.length - limit} not shown — ticked ones still count)</button>
          </div>
        )}
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span>Total: <b className="num">{money(total)}</b> real money across {inc.length} strateg{inc.length === 1 ? "y" : "ies"}</span>
        <span className="flex items-center gap-2 text-muted">All bots:
          <button onClick={() => setPlan({ ...plan, keepPaper: false, items: plan.items.map((i) => (i.kind === "bot" ? { ...i, mode: "replace" } : i)) })} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] hover:text-text">Replace</button>
          <button onClick={() => setPlan({ ...plan, keepPaper: true, items: plan.items.map((i) => (i.kind === "bot" ? { ...i, mode: "copy" } : i)) })} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] hover:text-text">Copy (keep paper)</button>
        </span>
      </div>

      {rd && (
        <div className="mt-2 rounded-lg border border-line bg-bg/40 p-2 text-[11.5px]">
          <div className="mb-1 font-semibold">What real money needs</div>
          <ul className="space-y-0.5">
            <Req ok={rd.twoFactor} text="2FA turned on" fix={<Link href="/settings" className="underline">Settings → Security</Link>} />
            <Req ok={rd.automatedRealMoney} text="Real-money bots switched on" fix="Real money switch (top bar, needs 2FA)" />
            {inc.some((i) => i.market !== "stock") && <Req ok={rd.liveCrypto && !!rd.cryptoAccount} text={`Real crypto: ${rd.cryptoAccount ? rd.cryptoAccount.label : "no account connected"}`} fix={<Link href="/wallet" className="underline">Wallet & Funding → connect an exchange or wallet</Link>} />}
            {inc.some((i) => i.market !== "crypto") && <Req ok={rd.liveStocks && !!rd.stockAccount} text={`Real stocks: ${rd.stockAccount ? rd.stockAccount.label : "no broker account connected"}`} fix={<Link href="/wallet" className="underline">Wallet & Funding → connect your broker</Link>} />}
          </ul>
        </div>
      )}

      {result ? (
        <div className="mt-2 space-y-1 text-[12px]">
          {result.done.map((d) => <div key={d} className="flex gap-1.5 text-up"><CheckCircle2 className="mt-px size-3.5 shrink-0" />{d}</div>)}
          {result.skipped.map((d) => <div key={d} className="flex gap-1.5 text-warn"><AlertTriangle className="mt-px size-3.5 shrink-0" />Skipped: {d}</div>)}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {rd?.noCode ? <span className="text-[11px] text-faint" title="Owner account: turned on in Settings → Security">No 2FA code needed (your account)</span> : <input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="2FA code" className="w-28 rounded-md border border-line bg-bg-2 px-2 py-1 text-[12.5px] num outline-none focus:border-accent/60" />}
          <button onClick={go} disabled={busy || (!rd?.noCode && code.length < 6) || total <= 0 || blockers.length > 0} className="flex items-center gap-1.5 rounded-lg bg-warn px-3 py-1.5 text-[12.5px] font-semibold text-bg disabled:opacity-50">
            <Rocket className="size-3.5" />{busy ? "Going live…" : `Jump in with ${money(total)} real money`}
          </button>
          {blockers.length > 0 && <span className="text-[11px] text-warn">Fix the items above first.</span>}
        </div>
      )}
    </div>
  );
}

function Req({ ok, text, fix }: { ok: boolean; text: string; fix: React.ReactNode }) {
  return <li className="flex flex-wrap items-center gap-1.5">{ok ? <CheckCircle2 className="size-3.5 text-up" /> : <AlertTriangle className="size-3.5 text-warn" />}<span className={ok ? "text-muted" : "text-text"}>{text}</span>{!ok && <span className="text-faint">· {fix}</span>}</li>;
}
