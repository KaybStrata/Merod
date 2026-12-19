"use client";
import { useEffect, useState } from "react";
import { ChevronDown, Eye, Loader2, Play, Power, Rocket } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { useRealtime, usePageTitle, useShell } from "@/components/shell/context";
import { RealMoneySwitch } from "@/components/shell/RealMoneySwitch";
import { cx, useToast } from "@/components/ui";
import { ago } from "@/lib/format";
import { ScopePnlCard } from "@/components/ScopePnl";
import { SkillsMenu } from "@/components/shell/SkillsMenu";
import { TakeProfit } from "@/components/TakeProfit";
import { TradingWallets } from "@/components/TradingWallets";
import { AllSeeChatMobile } from "@/components/allsee/AllSeeChatMobile";
import Link from "next/link";

/** The AllSee (tab) this page is showing; every request carries it (?i=2). */
let INST = 1;
const A = (path: string) => `${path}${path.includes("?") ? "&" : "?"}i=${INST}`;
const money = (n: number) => `${n < 0 ? "−" : n > 0 ? "+" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const px = (n: any) => (Number(n) >= 1 ? `$${Number(n).toFixed(2)}` : `$${Number(n).toPrecision(4)}`);

/** AllSee: one bot that scans everything, trades what the most signals agree on, and learns which signals pay. */
export default function AllSeePage() {
  usePageTitle({ section: "Automate · AllSee", title: "Sees everything, trades the best", accent: "best" });
  const toast = useToast();
  const { data, refresh, setData } = useApi<any>(A("/api/allsee"), { refreshMs: 10_000 });
  useRealtime((e) => { if (e.type === "allsee" || e.type === "fill") refresh(); });
  const [busy, setBusy] = useState<string | null>(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const s = data?.settings;
  const scan = s?.last_scan ?? {};
  // % change window for every percentage on this page (24h by default).
  const [win, setWin] = useState<number>(() => { try { return Number(localStorage.getItem("merod-allsee-win")) || 86400; } catch { return 86400; } });
  const pickWin = (w: number) => { setWin(w); try { localStorage.setItem("merod-allsee-win", String(w)); } catch { /* ignore */ } };
  const ids = [...new Set([...(scan.top ?? []).map((c: any) => c.assetId), ...((s?.top20_basket ?? []) as any[]).map((b: any) => b.assetId)])].join(",");
  const chg = useApi<any>(win !== 86400 && ids ? `/api/allsee/changes?secs=${win}&ids=${ids}` : null, { refreshMs: 30_000 }).data?.changes ?? null;
  const pctOf = (id: string, fallback24: number | null) => (win === 86400 ? fallback24 : chg ? chg[id] ?? null : null);
  // Tabs (remembered per browser).
  const TABS = [["overview", "Overview"], ["sees", "What it sees"], ["buying", "Buying & selling"], ["top", "Top loop"], ["trades", "Trades"], ["learned", "Learned"], ["wallets", "E-wallets"]] as const;
  type Tab = (typeof TABS)[number][0];
  // Tabs = separate AllSees (each its own settings, holdings, loop and P&L). Remembered in this browser.
  const [inst, setInst] = useState<number>(() => { try { return Number(localStorage.getItem("merod-allsee-inst")) || 1; } catch { return 1; } });
  INST = inst;
  const insts = useApi<any>("/api/allsee/instances", { refreshMs: 15_000 });
  const list: any[] = insts.data?.list ?? [{ instance: 1, name: "AllSee" }];
  const openInst = (n: number) => { setInst(n); INST = n; try { localStorage.setItem("merod-allsee-inst", String(n)); } catch { /* ignore */ } };
  const [tab, setTabState] = useState<Tab>(() => { try { return (localStorage.getItem(`merod-allsee-view-${inst}`) as Tab) || "overview"; } catch { return "overview"; } });
  useEffect(() => { try { setTabState((localStorage.getItem(`merod-allsee-view-${inst}`) as Tab) || "overview"); } catch { /* ignore */ } }, [inst]);
  const setView = (v: Tab) => { setTabState(v); try { localStorage.setItem(`merod-allsee-view-${inst}`, v); } catch { /* ignore */ } };
  async function newAllSee() {
    const name = prompt("Name the new AllSee (e.g. Meme hunter, Stocks only)", "");
    if (name === null) return;
    try { const r: any = await api("/api/allsee/instances", { method: "POST", json: { name: name || null } }); await insts.refresh(); openInst(r.instance); toast(`${name || `AllSee ${r.instance}`} is ready. It starts off, on paper; set it up and turn it on.`, "up"); }
    catch (e: any) { toast(e.message, "down"); }
  }
  async function renameAllSee(n: number, cur: string) {
    const name = prompt("Rename this AllSee", cur);
    if (name == null) return;
    try { await api("/api/allsee/instances", { method: "PATCH", json: { instance: n, name } }); insts.refresh(); } catch (e: any) { toast(e.message, "down"); }
  }
  async function closeAllSee(n: number, name: string) {
    if (!confirm(`Remove “${name}”? Its settings and history go away (its sold profit stays in your P&L). It must hold nothing.`)) return;
    try { await api(`/api/allsee/instances?i=${n}`, { method: "DELETE" }); await insts.refresh(); if (n === inst) openInst(1); toast(`Removed ${name}`, "up"); }
    catch (e: any) { toast(e.message, "down"); }
  }
  const owner = useShell().user?.role === "super_admin";

  async function patch(body: any, msg?: string) {
    setBusy("save");
    try { const r = await api(A("/api/allsee"), { method: "PATCH", json: body }); setData(r); setEdit({}); if (msg) toast(msg, "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  async function runNow() {
    setBusy("run");
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { rescan: true } }); setData(r.view); toast(r.line, "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  /** Manual scan: one full round per press (scan + buy strong setups + sell what hit its target), on or off. */
  async function manualScan() {
    setBusy("manual");
    try {
      const r: any = await api(A("/api/allsee"), { method: "POST", json: { manual: true } }); setData(r.view);
      toast(r.run?.notes?.length ? `Manual scan: ${r.run.notes.join(" · ")}` : r.run?.skipped === "no account" ? "No paper account to trade with" : `Manual scan: ${r.run?.seen ?? 0} coins & stocks checked, nothing strong enough to buy or ready to sell`, "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  async function buyOne(assetId: string, symbol: string) {
    setBusy(`buy:${assetId}`);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { assetId } }); setData(r.view); toast(r.line, /Couldn't/.test(r.line) ? "down" : "up"); }
    catch (e: any) { toast(`${symbol}: ${e.message}`, "down"); } finally { setBusy(null); }
  }
  const field = (k: string, label: string, v: any, suffix = "") => (
    <label className="flex flex-col gap-1 text-[11px]"><span className="text-faint">{label}</span>
      <span className="flex items-center gap-1"><input value={edit[k] ?? String(v ?? "")} onChange={(e) => setEdit({ ...edit, [k]: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal"
        className="w-24 rounded-md border border-line bg-bg px-2 py-1 text-[12.5px] text-text outline-none focus:border-accent/60" />{suffix && <span className="text-faint">{suffix}</span>}</span></label>
  );

  if (!data) return <div className="p-6 text-sm text-muted">Loading…</div>;
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 text-xl font-semibold"><Eye className="size-5 text-accent-2" /> {list.find((t) => t.instance === inst)?.name ?? "AllSee"}</div>
        <span className={cx("rounded-full border px-2 py-0.5 text-[11px] font-semibold", s.active ? "border-up/40 text-up" : "border-line text-muted")}>{s.active ? "● Running" : "Off"}</span>
        <span className="text-[12px] text-faint">{s.last_run_at ? `last scan ${ago(s.last_run_at)} · ${scan.seen ?? 0} coins & stocks seen` : "hasn't scanned yet"}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-lg border border-line px-2 py-1" title="Merod's Real money switch (for all of Merod; needs 2FA)"><RealMoneySwitch owner={owner} /></span>
          <AllSeeJumpIn s={s} onPatch={patch} open={jumpOpen} onToggle={() => setJumpOpen((o) => !o)} />
          <button onClick={runNow} disabled={!!busy} title="Refresh what AllSee sees (doesn't buy or sell)" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-muted hover:text-text">{busy === "run" ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}Scan now</button>
          <button onClick={manualScan} disabled={!!busy} title="One full round per press: scan everything, buy the strong setups (your settings and skills apply), sell anything that hit its target. Works even while AllSee is off."
            className="inline-flex items-center gap-1.5 rounded-lg border border-accent/50 px-3 py-1.5 text-[12.5px] font-semibold text-accent-2 hover:bg-accent/10">{busy === "manual" ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}Manual scan</button>
          <button onClick={() => patch({ active: !s.active }, s.active ? "AllSee is off. Open trades stay as they are." : "AllSee is on: it scans every minute and trades on paper.")} disabled={!!busy}
            className={cx("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold", s.active ? "border border-down/50 text-down" : "bg-grad text-bg")}><Power className="size-3.5" />{s.active ? "Turn off" : "Turn on"}</button>
        </div>
      </div>
      <p onClick={(e) => (e.currentTarget as HTMLElement).classList.toggle("line-clamp-2")} title="Tap to show more / less" className="line-clamp-2 cursor-pointer text-[12.5px] text-muted sm:line-clamp-none">AllSee scans everything at once: what made <b>you</b> money, what the wallets you mimic and the top public wallets are trading, what other Merod traders are buying, the strongest movers in crypto and stocks, and what Tomo learned. It buys what the most signals agree on, sells at its take-profit (or stop-loss), and after every closed trade gives the signals that really made money more say. {s.real_money ? "REAL money (your live accounts; the Real money switch, 2FA and your limits apply)" : "Paper money"}; your skills and profit-only rule still apply.</p>

      {jumpOpen && <JumpInPanel data={data} owner={owner} name={list.find((t) => t.instance === inst)?.name ?? "AllSee"} onPatch={patch} onClose={() => setJumpOpen(false)} />}
      <div>
        <div className="flex items-end gap-0.5 overflow-x-auto border-b border-line px-1" role="tablist" aria-label="Your AllSees">
          {list.map((t) => {
            const on = t.instance === inst;
            return (
              <div key={t.instance} role="tab" aria-selected={on} onClick={() => openInst(t.instance)} onDoubleClick={() => renameAllSee(t.instance, t.name)}
                onAuxClick={(e) => { if (e.button === 1 && t.instance !== 1) { e.preventDefault(); closeAllSee(t.instance, t.name); } }}
                title={`${t.name} · ${t.active ? "running" : "off"}${t.top ? " · Top loop on" : ""}${t.real ? " · REAL money" : " · paper"} · ${t.open} held · sold profit ${money(t.profit)} — double-click to rename`}
                className={cx("group relative -mb-px flex min-w-[130px] max-w-[220px] shrink-0 cursor-pointer select-none items-center gap-1.5 rounded-t-xl border px-3 py-1.5 text-[12.5px]",
                  on ? "border-line border-b-bg bg-bg font-semibold text-text" : "border-transparent text-muted hover:bg-panel hover:text-text")}>
                <span className={cx("size-1.5 shrink-0 rounded-full", t.active || t.top ? "bg-up" : "bg-line-2")} />
                <Eye className={cx("size-3 shrink-0", on ? "text-accent-2" : "text-faint")} />
                <span className="min-w-0 flex-1 truncate">{t.name}</span>
                {t.real && <span className="rounded bg-down/20 px-1 text-[9.5px] font-bold text-down">REAL</span>}
                {t.open > 0 && <span className="text-[10px] text-faint">{t.open}</span>}
                {t.instance !== 1 && <button onClick={(e) => { e.stopPropagation(); closeAllSee(t.instance, t.name); }} aria-label={`Remove ${t.name}`} className={cx("rounded-full px-1 text-[12px] leading-none text-faint hover:bg-panel-2 hover:text-text", !on && "opacity-0 group-hover:opacity-100")}>×</button>}
              </div>
            );
          })}
          <button onClick={newAllSee} aria-label="New AllSee" title="New AllSee: another one with its own settings, holdings and loop" className="mb-1 ml-1 flex size-7 shrink-0 items-center justify-center rounded-full text-[16px] text-muted hover:bg-panel hover:text-text">+</button>
        </div>
        <div className="flex flex-wrap items-center gap-1 px-1 pt-2 text-[11.5px]">
          <span className="text-faint">View</span>
          {TABS.map(([k, label]) => <button key={k} onClick={() => setView(k)} className={cx("rounded-md px-2 py-0.5", tab === k ? "bg-accent/15 font-semibold text-text" : "text-muted hover:text-text")}>{label}</button>)}
        </div>
      </div>

      {tab === "overview" && <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {data.frames.map((f: any) => (
          <div key={f.label} className="rounded-xl border border-line bg-panel p-3">
            <div className="text-[11px] text-faint">Profit (sold) · {f.label === "all" ? "all time" : `last ${f.label}`}</div>
            <div className={cx("num text-xl font-semibold", f.profit > 0 ? "text-up" : f.profit < 0 ? "text-down" : "text-text")}>{money(f.profit)}</div>
            <div className="text-[11px] text-muted">{f.wins}/{f.closed} trades won</div>
          </div>
        ))}
      </div>
      <AllSeeActivity data={data} />
      <TradingWallets key={`tw-${inst}`} scope={`allsee:${inst}`} title={`Which wallet pays for ${list.find((t) => t.instance === inst)?.name ?? "AllSee"}'s buys`} />
      <AllSeeTakeProfit key={`tp-${inst}`} inst={inst} />
      <AllSeeBox onView={(v) => setData(v)} />
      </div>
      <SeesSide scan={scan} s={s} data={data} pctOf={pctOf} win={win} onMore={() => setView("sees")} onView={(v) => setData(v)} />
      </div>}

      {tab === "buying" && <>
      <AllSeeBox onView={(v) => setData(v)} />
      <Buying s={s} busy={!!busy} onPatch={patch} open={data.open} onView={(v) => setData(v)} />
      <div className="rounded-xl border border-line bg-panel p-3">
        <div className="mb-2 text-[13px] font-semibold">Settings</div>
        <div className="flex flex-wrap items-end gap-3">
          {field("tradeUsd", "Each buy", s.trade_usd, "$")}
          {field("takeProfitPct", "Take profit", s.take_profit_pct, "%")}
          {field("takeProfitUsd", "Or sell at $ profit (0 = off)", s.take_profit_usd, "$")}
          {field("stopLossPct", "Stop-loss (0 = none)", s.stop_loss_pct, "%")}
          {Object.keys(edit).length > 0 && <button onClick={() => patch(Object.fromEntries(Object.entries(edit).map(([k, v]) => [k, Number(v)])), "Saved")} disabled={!!busy} className="rounded-lg bg-grad px-3 py-1.5 text-[12.5px] font-semibold text-bg">Save</button>}
        </div>
      </div>
      </>}

      {tab === "top" && <Top20 s={s} open={data.open.filter((t: any) => t.kind === "top20")} busy={!!busy} onPatch={patch} pctOf={pctOf} win={win} onPick={pickWin} onView={(v) => setData(v)} />}

      {tab === "sees" && <div className="space-y-4">
        <div className="rounded-xl border border-line bg-panel p-3">
          <RescanBar s={s} onView={(v) => setData(v)} onEvery={(sec) => patch({ everySec: sec }, "Rescan interval saved")} />
          <WindowPicker win={win} onPick={pickWin} />
          <div className="mb-2 text-[13px] font-semibold">What AllSee sees now <span className="text-[11px] font-normal text-faint">candidates it&apos;s watching (not holdings) · {s.auto_buy === false ? "auto-buy is off: use Buy" : `auto-buys at score ≥ ${Number(s.min_score)} with 2+ signals`}</span></div>
          {!(scan.top ?? []).length ? <div className="text-[12px] text-faint">Press “Scan now” to see what it finds.</div> : (
            <ol className="divide-y divide-line/60 text-[12px]">
              {scan.top.map((c: any) => (
                <li key={c.assetId} className="py-1.5">
                  <div className="flex items-center gap-2"><span className="font-semibold">{c.symbol}</span><span className="text-faint">{c.assetClass}</span><span className="text-faint">{px(c.price)}</span>
                    {(() => { const v = pctOf(c.assetId, c.change24h); return v != null ? <span className={v >= 0 ? "text-up" : "text-down"} title={`Change over ${winLabel(win)}`}>{v >= 0 ? "+" : ""}{Number(v).toFixed(2)}% <span className="text-faint">{winLabel(win)}</span></span> : <span className="text-faint">— {winLabel(win)}</span>; })()}
                    <span className={cx("ml-auto num rounded px-1.5 font-semibold", c.score >= Number(s.min_score) && c.signals.length >= 2 ? "bg-up/15 text-up" : "bg-panel-2 text-muted")}>score {Number(c.score).toFixed(2)}</span></div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1">{c.signals.map((g: any) => <span key={g.key} title={g.note} className="rounded bg-accent-soft px-1.5 text-[10.5px] text-accent-2">{data.labels[g.key] ?? g.key}</span>)}
                    {data.open.some((t: any) => t.asset_id === c.assetId)
                      ? <span className="ml-auto rounded bg-up/15 px-1.5 text-[10.5px] font-semibold text-up" title={`${data.open.filter((t: any) => t.asset_id === c.assetId).length} lot(s) held`}>Holding{data.open.filter((t: any) => t.asset_id === c.assetId).length > 1 ? ` ×${data.open.filter((t: any) => t.asset_id === c.assetId).length}` : ""}</span>
                      : <span className="ml-auto text-[10.5px] text-faint">Watching</span>}
                    <BuyPanel c={c} s={s} more={data.open.some((t: any) => t.asset_id === c.assetId)} onDone={(v) => setData(v)} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>}

      {tab === "trades" && <>
      <Buying s={s} busy={!!busy} onPatch={patch} open={data.open} onView={(v) => setData(v)} />
          <div className="rounded-xl border border-line bg-panel p-3">
            <div className="mb-2 text-[13px] font-semibold">Open trades from the scan ({data.open.filter((t: any) => t.kind !== "top20").length})</div>
            {!data.open.filter((t: any) => t.kind !== "top20").length ? <div className="text-[12px] text-faint">None yet.</div> : data.open.filter((t: any) => t.kind !== "top20").map((t: any) => {
              const g = Number(t.entry_px) > 0 ? ((Number(t.last_price) - Number(t.entry_px)) / Number(t.entry_px)) * 100 : 0;
              return <div key={t.id} className="flex flex-wrap items-center gap-2 border-b border-line/50 py-1 text-[12px] last:border-0"><span className="font-semibold">{t.symbol}</span><span className="text-faint">in {px(t.entry_px)} → {px(t.last_price)}</span><span className={cx("num", g >= 0 ? "text-up" : "text-down")}>{g >= 0 ? "+" : ""}{g.toFixed(2)}%</span>
                <SellAt trade={t} onSaved={(view) => setData(view)} /></div>;
            })}
          </div>
      <div className="rounded-xl border border-line bg-panel p-3">
        <div className="mb-2 text-[13px] font-semibold">Closed trades</div>
        {!data.closed.length ? <div className="text-[12px] text-faint">None yet.</div> : (
          <div className="overflow-x-auto"><table className="w-full text-[12px]"><thead className="text-left text-[11px] text-faint"><tr><th className="py-1 pr-2 font-medium">When</th><th className="pr-2 font-medium">Coin/stock</th><th className="pr-2 font-medium">In → out</th><th className="pr-2 font-medium">Profit</th><th className="pr-2 font-medium">Why bought</th><th className="font-medium">Result</th></tr></thead>
            <tbody className="divide-y divide-line/60">{data.closed.map((t: any) => (
              <tr key={t.id}><td className="py-1 pr-2 text-faint">{ago(t.closed_at ?? t.opened_at)}</td><td className="pr-2 font-semibold">{t.symbol}</td>
                <td className="num pr-2 text-muted">{t.entry_px ? px(t.entry_px) : "—"} → {t.exit_px ? px(t.exit_px) : "—"}</td>
                <td className={cx("num pr-2", Number(t.pnl) > 0 ? "text-up" : Number(t.pnl) < 0 ? "text-down" : "text-muted")}>{t.status === "closed" ? money(Number(t.pnl ?? 0)) : "—"}</td>
                <td className="pr-2 text-muted">{(t.signals ?? []).map((g: any) => data.labels[g.key] ?? g.key).join(", ")}</td>
                <td className={t.status === "failed" ? "text-down" : "text-muted"}>{t.status === "failed" ? `Not bought: ${t.close_reason ?? ""}` : t.close_reason}</td></tr>
            ))}</tbody></table></div>
        )}
      </div>
      </>}

      {tab === "learned" && <>
          <div className="rounded-xl border border-line bg-panel p-3">
            <div className="mb-2 text-[13px] font-semibold">What AllSee learned <span className="text-[11px] font-normal text-faint">weight = how much say each signal gets (starts at 1.0)</span></div>
            {!data.weights.length ? <div className="text-[12px] text-faint">It learns after its first closed trades.</div> : data.weights.map((w: any) => (
              <div key={w.signal} className="flex items-center gap-2 py-0.5 text-[12px]"><span className="min-w-0 flex-1 truncate">{w.label}</span><span className="text-faint">{w.wins}/{w.trades} won · avg {(Number(w.sum_ret) / Math.max(1, Number(w.trades))).toFixed(2)}%</span>
                <span className={cx("num w-12 text-right font-semibold", Number(w.weight) > 1 ? "text-up" : Number(w.weight) < 1 ? "text-down" : "text-muted")}>{Number(w.weight).toFixed(2)}×</span></div>
            ))}
          </div>
      </>}

      {tab === "wallets" && <><TradingWallets key={`tw2-${inst}`} scope={`allsee:${inst}`} /><AllSeeTakeProfit key={`tp2-${inst}`} inst={inst} /></>}

      <MasterSwitches s={s} open={data.open} onDone={(v) => setData(v)} />
      <AllSeeChatMobile key={`chat-${inst}`} inst={inst} name={list.find((t) => t.instance === inst)?.name ?? "AllSee"} onChanged={() => { refresh(); insts.refresh(); }} />
      <RevampButton onView={(v) => setData(v)} className="items-start" />
    </div>
  );
}

/** Top 20 loop: every N hours the top 10 Solana meme coins + top 10 stocks; $X each, sold at +Y%, bought again. */
/** Overview's side panel: what AllSee is watching right now (top candidates, score, held or watching), live. */
function SeesSide({ scan, s, data, pctOf, win, onMore, onView }: { scan: any; s: any; data: any; pctOf: (id: string, f: number | null) => number | null; win: number; onMore: () => void; onView: (v: any) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const top: any[] = (scan?.top ?? []).slice(0, 10);
  const held = (id: string) => data.open.filter((t: any) => t.asset_id === id).length;
  const ok = (c: any) => c.score >= Number(s.min_score) && (c.signals?.length ?? 0) >= 2;
  async function rescan() {
    setBusy(true);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { rescan: true } }); if (r.view) onView(r.view); toast(r.line ?? "Rescanned", "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <aside className="rounded-xl border border-line bg-panel p-3 xl:sticky xl:top-3">
      <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold"><Eye className="size-3.5 text-accent-2" />What it sees
        <span className="ml-1 text-[10.5px] font-normal text-faint">{scan?.at ? `scanned ${ago(scan.at)} · ${scan.seen ?? 0} looked at` : "not scanned yet"}</span></div>
      <p className="mb-2 text-[10.5px] text-faint">{s.auto_buy === false ? "Auto-buy is off: these are only watched." : `Buys at score ≥ ${Number(s.min_score)} with 2+ signals agreeing.`}</p>
      {!top.length ? <div className="text-[12px] text-faint">Nothing yet. Press Scan now.</div> : (
        <ol className="divide-y divide-line/60 text-[12px]">
          {top.map((c: any) => {
            const v = pctOf(c.assetId, c.change24h), h = held(c.assetId);
            return (
              <li key={c.assetId} className="py-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="max-w-[90px] truncate font-semibold">{c.symbol}</span>
                  {v != null && <span className={cx("text-[11px]", v >= 0 ? "text-up" : "text-down")}>{v >= 0 ? "+" : ""}{Number(v).toFixed(1)}%</span>}
                  <span className={cx("ml-auto num rounded px-1.5 text-[11px] font-semibold", ok(c) ? "bg-up/15 text-up" : "bg-panel-2 text-muted")} title={ok(c) ? "Strong enough to buy" : "Watching: not strong enough yet"}>{Number(c.score).toFixed(1)}</span>
                  <span className={cx("w-[58px] text-right text-[10.5px]", h ? "font-semibold text-up" : "text-faint")}>{h ? `Holding${h > 1 ? ` ×${h}` : ""}` : "Watching"}</span>
                </div>
                {(c.signals?.length ?? 0) > 0 && <div className="mt-0.5 truncate text-[10.5px] text-accent-2/90">{c.signals.map((g: any) => data.labels[g.key] ?? g.key).join(" · ")}</div>}
              </li>
            );
          })}
        </ol>
      )}
      <div className="mt-2 flex items-center gap-2">
        <button onClick={rescan} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11.5px] font-semibold text-muted hover:text-text disabled:opacity-60">{busy ? <Loader2 className="size-3 animate-spin" /> : <Eye className="size-3" />}Scan now</button>
        <button onClick={onMore} className="ml-auto text-[11.5px] text-accent-2 hover:underline">All of it, with Buy →</button>
      </div>
      <p className="mt-1 text-[10px] text-faint">Change over {winLabel(win)}. Scan now only looks; it doesn&apos;t buy.</p>
    </aside>
  );
}

/** Revamp: save any changes not saved yet, then apply the settings to everything AllSee already holds and run it all again now. */
function RevampButton({ pending, onView, onSaved, className }: { pending?: Record<string, any>; onView: (v: any) => void; onSaved?: () => void; className?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  async function go() {
    if (!confirm("Revamp AllSee with your current settings?\n\n• Unsaved changes are saved first\n• The Top loop list is picked again now and missing ones are bought at the new amount\n• Every holding is checked against the new sell targets now\n• Looping holdings re-buy at the new amount\n\nNothing is sold at a loss (your profit-only rule still applies).")) return;
    setBusy(true);
    try {
      if (pending && Object.keys(pending).length) { const v = await api(A("/api/allsee"), { method: "PATCH", json: pending }); onView(v); onSaved?.(); }
      const r: any = await api(A("/api/allsee"), { method: "POST", json: { revamp: true } });
      if (r.view) onView(r.view);
      setLine(r.line); toast("Revamped with the new settings", "up");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <button onClick={go} disabled={busy} title="Apply your new settings to everything AllSee is doing and run it all again now"
        className="inline-flex items-center gap-1.5 rounded-lg border border-accent/60 bg-accent/10 px-3 py-1.5 text-[12.5px] font-semibold text-accent-2 transition hover:bg-accent/20 active:scale-[0.98] disabled:opacity-60">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <span aria-hidden>⟳</span>}{busy ? "Revamping…" : "Revamp"}
      </button>
      {line && <p className="fade-up max-w-[640px] text-[11px] text-muted">{line}</p>}
    </div>
  );
}

function Top20({ s, open, busy, onPatch, pctOf, win, onPick, onView }: { s: any; open: any[]; busy: boolean; onPatch: (b: any, msg?: string) => void; pctOf: (id: string, f: number | null) => number | null; win: number; onPick: (w: number) => void; onView: (v: any) => void }) {
  const [v, setV] = useState<Record<string, string>>({});
  const basket: any[] = Array.isArray(s.top20_basket) ? s.top20_basket : [];
  const nC = Number(s.top_coins ?? 10), nS = Number(s.top_stocks ?? 10);
  const next = s.top20_refreshed_at ? new Date(new Date(s.top20_refreshed_at).getTime() + Number(s.top20_every_hours) * 3600_000) : null;
  const inp = (k: string, label: string, val: any, suffix: string) => (
    <label className="flex flex-col gap-1 text-[11px]"><span className="text-faint">{label}</span>
      <span className="flex items-center gap-1"><input value={v[k] ?? String(val ?? "")} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, "") })} inputMode="decimal"
        className="w-20 rounded-md border border-line bg-bg px-2 py-1 text-[12.5px] text-text outline-none focus:border-accent/60" /><span className="text-faint">{suffix}</span></span></label>
  );
  return (
    <div className="rounded-xl border border-accent/30 bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-[13px] font-semibold">Top {nC + nS} loop</div>
        <span className="text-[11.5px] text-muted">every {fmtHours(Number(s.top20_every_hours))}: top {nC} Solana meme coins + top {nS} stocks · ${Number(s.top20_usd)} each · sell each at +{Number(s.top20_tp_pct)}% · buy again</span>
        <button onClick={() => onPatch({ top20Active: !s.top20_active }, s.top20_active ? `Top ${nC + nS} loop is off. Open lots still sell at their target.` : `Top ${nC + nS} loop is on: it picks them now and loops them.`)} disabled={busy}
          role="switch" aria-checked={!!s.top20_active}
          className={cx("ml-auto relative h-6 w-11 rounded-full border transition-colors", s.top20_active ? "border-up/50 bg-up/30" : "border-line bg-panel-2")}>
          <span className={cx("absolute top-0.5 size-4.5 rounded-full bg-text transition-all", s.top20_active ? "left-[22px]" : "left-0.5")} style={{ width: 18, height: 18 }} />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {inp("topCoins", "Meme coins", nC, "#")}
        {inp("topStocks", "Stocks", nS, "#")}
        <RefreshEvery hours={Number(s.top20_every_hours)} busy={busy} onSave={(h) => onPatch({ top20EveryHours: h }, `Top ${nC + nS} refreshes every ${fmtHours(h)}`)} />
        {inp("top20Usd", "Each buy", s.top20_usd, "$")}
        {inp("top20TpPct", "Sell at", s.top20_tp_pct, "%")}
        {Object.keys(v).length > 0 && <button onClick={() => { onPatch(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "topCoins" || k === "topStocks" ? Math.min(50, Math.round(Number(x))) : Number(x)])), "Saved"); setV({}); }} disabled={busy} className="rounded-lg bg-grad px-3 py-1.5 text-[12.5px] font-semibold text-bg">Save</button>}
        <RevampButton pending={Object.keys(v).length ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "topCoins" || k === "topStocks" ? Math.min(50, Math.round(Number(x))) : Number(x)])) : undefined} onView={onView} onSaved={() => setV({})} />
        <span className="text-[11px] text-faint">{s.top20_refreshed_at ? `picked ${ago(s.top20_refreshed_at)}${next ? ` · next pick ${next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}` : "not picked yet"}</span>
      </div>
      {basket.length > 0 && <div className="mt-2"><WindowPicker win={win} onPick={onPick} /></div>}
      {basket.length > 0 && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {(["meme", "stock"] as const).map((g) => (
            <div key={g} className="rounded-lg border border-line p-2 text-[11.5px]">
              <div className="mb-1 font-semibold text-faint">{g === "meme" ? `Top ${nC} Solana meme coins` : `Top ${nS} stocks`}</div>
              {basket.filter((b) => b.group === g).map((b) => {
                const lot = open.find((t) => t.asset_id === b.assetId);
                const gp = lot && Number(lot.entry_px) > 0 ? ((Number(lot.last_price) - Number(lot.entry_px)) / Number(lot.entry_px)) * 100 : null;
                return <div key={b.assetId} className="flex gap-2"><span className="w-20 truncate font-semibold">{b.symbol}</span>{(() => { const v = pctOf(b.assetId, Number(b.change24h)); return <span className={cx(v == null ? "text-faint" : v >= 0 ? "text-up" : "text-down")}>{v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`} <span className="text-faint">{winLabel(win)}</span></span>; })()}
                  <span className={cx("ml-auto num", gp == null ? "text-faint" : gp >= 0 ? "text-up" : "text-down")}>{gp == null ? "buying…" : `holding ${gp >= 0 ? "+" : ""}${gp.toFixed(3)}%`}</span></div>;
              })}
              {!basket.filter((b) => b.group === g).length && <div className="text-faint">{g === "stock" ? "No stock qualifies right now (market closed or no gainers with volume)." : "No meme coin qualifies right now."}</div>}
            </div>
          ))}
        </div>
      )}
      <p className="mt-2 text-[10.5px] text-faint">Paper money. Your profit-only rule still applies: +{Number(s.top20_tp_pct)}% is smaller than trading fees, so each sale waits until the price covers fees and it&apos;s truly in profit.</p>
    </div>
  );
}

const SCAN_EVERY: [number, string][] = [[15, "15 sec"], [30, "30 sec"], [60, "1 min"], [300, "5 min"], [900, "15 min"], [1800, "30 min"], [3600, "1 hour"], [14400, "4 hours"]];
/** Buying: auto-buy or watch only, paper or real money, loop, which markets, how much, and how often it scans. */
function Buying({ s, busy, onPatch, open, onView }: { s: any; busy: boolean; onPatch: (b: any, msg?: string) => void; open: any[]; onView: (v: any) => void }) {
  const seg = (on: boolean, label: string, onClick: () => void, tone = "accent") => (
    <button onClick={onClick} disabled={busy} className={cx("rounded-md px-2.5 py-1 text-[12px] font-semibold", on ? (tone === "real" ? "bg-down/20 text-down" : "bg-accent/20 text-accent-2") : "text-muted hover:text-text")}>{label}</button>
  );
  const box = (title: string, children: any) => <div className="flex flex-col gap-1"><span className="text-[11px] text-faint">{title}</span><div className="flex rounded-lg border border-line p-0.5">{children}</div></div>;
  return (
    <div className="rounded-xl border border-line bg-panel p-3">
      <div className="mb-2 text-[13px] font-semibold">Buying</div>
      <div className="flex flex-wrap items-end gap-3">
        {box("Purchasing", <>{seg(s.auto_buy !== false, "Auto-buy", () => onPatch({ autoBuy: true }, "AllSee buys the best setups on its own"))}{seg(s.auto_buy === false, "Watch only", () => onPatch({ autoBuy: false }, "Watch only: AllSee scans but doesn't buy (use Buy on a candidate)"))}</>)}
        {box("Money", <>{seg(!s.real_money, "Paper", () => onPatch({ realMoney: false }, "Paper money"))}{seg(!!s.real_money, "Real", () => { if (confirm("Use REAL money for AllSee? It buys from your live account for each coin/stock. The Real money switch, 2FA and your limits still apply, and orders may wait for your approval.")) onPatch({ realMoney: true }, "Real money: AllSee buys from your live accounts (switch + 2FA still apply)"); }, "real")}</>)}
        {box("Loop", <>{seg(s.loop !== false, "On", () => onPatch({ loop: true }, "Loop on: after a sale it can buy the same coin again"))}{seg(s.loop === false, "Off", () => onPatch({ loop: false }, "Loop off: each coin/stock is traded once a day at most"))}</>)}
        {box("Markets", <>{seg(s.markets === "both" || !s.markets, "Both", () => onPatch({ markets: "both" }))}{seg(s.markets === "crypto", "Coins", () => onPatch({ markets: "crypto" }))}{seg(s.markets === "stocks", "Stocks", () => onPatch({ markets: "stocks" }))}</>)}
        <SellAllButton onView={onView} />
        <SellProfitsButton open={open} onView={onView} />
        <SellHoldingsButton open={open} onView={onView} />
        <SellEverythingButton open={open} onView={onView} />
        <label className="flex flex-col gap-1 text-[11px]"><span className="text-faint">Scan every</span>
          <select value={Number(s.every_sec)} onChange={(e) => onPatch({ everySec: Number(e.target.value) }, "Scan interval saved")} disabled={busy}
            className="rounded-lg border border-line bg-bg px-2 py-1.5 text-[12.5px] text-text">{SCAN_EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      </div>
      <p className="mt-2 text-[11px] text-faint">How much: “Each buy” ($ per coin/stock) is in Settings below; there's no total cap, so it keeps buying good setups while you have cash.{s.real_money ? " Real money: the Real money switch, 2FA and your limits apply; some orders may wait for your approval." : ""}</p>
    </div>
  );
}

/** "Sell at $X" and "sell at +X%" on one holding. */
function SellAt({ trade, onSaved }: { trade: any; onSaved: (view: any) => void }) {
  const toast = useToast();
  const cur = { price: trade.target_price ? String(Number(trade.target_price)) : "", pct: trade.target_pct ? String(Number(trade.target_pct)) : "" };
  const [v, setV] = useState(cur);
  async function save(k: "price" | "pct") {
    try {
      const json = k === "price" ? { tradeId: trade.id, targetPrice: v.price === "" ? null : Number(v.price) } : { tradeId: trade.id, targetPct: v.pct === "" ? null : Number(v.pct) };
      const r: any = await api(A("/api/allsee"), { method: "POST", json }); onSaved(r.view); toast(r.line, "up");
    } catch (e: any) { toast(e.message, "down"); }
  }
  const box = (k: "price" | "pct", pre: string, post: string, ph: string) => (
    <span className="flex items-center gap-1">{pre}
      <input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, "") })} onKeyDown={(e) => { if (e.key === "Enter") save(k); }} placeholder={ph} inputMode="decimal"
        className="w-16 rounded border border-line bg-bg px-1.5 py-0.5 text-[11.5px] text-text outline-none focus:border-accent/60" />{post}
      {v[k] !== cur[k] && <button onClick={() => save(k)} className="rounded bg-grad px-1.5 py-0.5 text-[10.5px] font-semibold text-bg">Set</button>}
    </span>
  );
  async function opt(json: any) {
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { tradeId: trade.id, ...json } }); onSaved(r.view); toast(r.line, "up"); } catch (e: any) { toast(e.message, "down"); }
  }
  return (
    <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-faint">
      {box("pct", "sell at +", "%", "profit")}
      <ProfitUsd value={trade.target_usd} onSave={(v) => opt({ targetUsd: v })} />
      {box("price", "or $", "", "price")}
      <button onClick={() => opt({ loop: !trade.loop })} title="Loop: when it sells, buy it again with the same settings"
        className={cx("rounded border px-1.5 py-0.5 text-[10.5px] font-semibold", trade.loop ? "border-up/50 bg-up/10 text-up" : "border-line text-muted hover:text-text")}>Loop {trade.loop ? "on" : "off"}</button>
      {trade.loop && <HoldingLoopFor trade={trade} onSave={(m) => opt({ loopMinutes: m })} />}
    </span>
  );
}

const EXAMPLES = ["how is AllSee doing?", "create an e-wallet called Savings", "send 20% of profits to Savings", "$100 each, sell at 3%, stop loss 4%", "only stocks, scan every 5 min", "top 20 every 2 hours $50 each sell at 0.5%", "sell everything at 2%", "every day at 9:30am turn on"];
/** AllSee's own prompt box: change anything it does, buy/sell, schedule actions, or ask how it's doing. */
function AllSeeBox({ onView }: { onView: (v: any) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ q: string; a: string }[]>([]);
  async function send(t = text) {
    const qy = t.trim(); if (!qy) return;
    setBusy(true); setText("");
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { command: qy } }); onView(r.view); setLog((l) => [{ q: qy, a: r.reply }, ...l].slice(0, 6)); }
    catch (e: any) { setLog((l) => [{ q: qy, a: `Error: ${e.message}` }, ...l].slice(0, 6)); } finally { setBusy(false); }
  }
  return (
    <div className="rounded-xl border border-accent/30 bg-panel p-3">
      <div className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><Eye className="size-4 text-accent-2" />Tell AllSee what to do</div>
      <div className="flex gap-2">
        <SkillsMenu only="allsee" onInsert={(t) => setText(t)} />
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") send(); }} disabled={busy}
          placeholder="e.g. “$100 each, sell at 3%, only coins”, “buy SOL”, “sell SOL at $150”, “every 4 hours buy BONK $50”, “how is AllSee doing?”"
          className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-2 text-[13px] text-text outline-none focus:border-accent/60" />
        <button onClick={() => send()} disabled={busy || !text.trim()} className="rounded-lg bg-grad px-3 py-2 text-[12.5px] font-semibold text-bg disabled:opacity-60">{busy ? <Loader2 className="size-4 animate-spin" /> : "Send"}</button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">{EXAMPLES.map((e) => <button key={e} onClick={() => send(e)} disabled={busy} className="rounded-md border border-line px-2 py-0.5 text-[11px] text-muted hover:border-accent/40 hover:text-text">{e}</button>)}</div>
      {log.length > 0 && (
        <div className="mt-2 space-y-2">
          {log.map((m, i) => (
            <div key={i} className="rounded-lg bg-bg-2/60 p-2 text-[12px]">
              <div className="text-faint">› {m.q}</div>
              <div className="mt-0.5 whitespace-pre-wrap text-text">{m.a}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const fmtHours = (h: number) => (h < 1 / 60 ? `${+(h * 3600).toFixed(0)} sec` : h < 1 ? `${+(h * 60).toFixed(2)} min` : h >= 24 && h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${+h.toFixed(2)} h`);
/** "Refresh every" any length: a number + minutes / hours / days. */
function RefreshEvery({ hours, busy, onSave }: { hours: number; busy: boolean; onSave: (h: number) => void }) {
  const initUnit = hours < 1 / 60 ? "sec" : hours < 1 ? "min" : hours >= 24 && hours % 24 === 0 ? "days" : "hours";
  const toUnit = (h: number, u: string) => String(+(u === "sec" ? h * 3600 : u === "min" ? h * 60 : u === "days" ? h / 24 : h).toFixed(4));
  const [unit, setUnit] = useState(initUnit);
  const [val, setVal] = useState(toUnit(hours, initUnit));
  const h = (Number(val) || 0) * (unit === "sec" ? 1 / 3600 : unit === "min" ? 1 / 60 : unit === "days" ? 24 : 1);
  const changed = Math.abs(h - hours) > 1e-9;
  const ok = h >= 15 / 3600 - 1e-9 && h <= 168;
  return (
    <label className="flex flex-col gap-1 text-[11px]"><span className="text-faint">Refresh every</span>
      <span className="flex items-center gap-1">
        <input value={val} onChange={(e) => setVal(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter" && changed && ok) onSave(h); }} inputMode="decimal" placeholder="4"
          className="w-16 rounded-md border border-line bg-bg px-2 py-1 text-[12.5px] text-text outline-none focus:border-accent/60" />
        <select value={unit} onChange={(e) => { setUnit(e.target.value); }} className="rounded-md border border-line bg-bg px-1.5 py-1 text-[12px] text-text">
          <option value="sec">seconds</option><option value="min">minutes</option><option value="hours">hours</option><option value="days">days</option>
        </select>
        {changed && <button onClick={() => ok && onSave(h)} disabled={busy || !ok} title={ok ? "" : "From 15 seconds to 7 days"} className="rounded-md bg-grad px-2 py-1 text-[11.5px] font-semibold text-bg disabled:opacity-50">Save</button>}
      </span>
      {changed && !ok && <span className="text-down">From 15 seconds to 7 days</span>}
    </label>
  );
}

/** "or $X profit" on a holding. */
function ProfitUsd({ value, onSave }: { value: any; onSave: (v: number | null) => void }) {
  const cur = value ? String(Number(value)) : "";
  const [v, setV] = useState(cur);
  return (
    <span className="flex items-center gap-1">or $
      <input value={v} onChange={(e) => setV(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") onSave(v === "" ? null : Number(v)); }} placeholder="profit" inputMode="decimal"
        className="w-16 rounded border border-line bg-bg px-1.5 py-0.5 text-[11.5px] text-text outline-none focus:border-accent/60" />profit
      {v !== cur && <button onClick={() => onSave(v === "" ? null : Number(v))} className="rounded bg-grad px-1.5 py-0.5 text-[10.5px] font-semibold text-bg">Set</button>}
    </span>
  );
}

/** Buy a candidate with its own position size, sell at % and/or $ profit, and loop. */
function BuyPanel({ c, s, more = false, onDone }: { c: any; s: any; more?: boolean; onDone: (view: any) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ usd: String(Number(s.trade_usd)), pct: String(Number(s.take_profit_pct)), profit: Number(s.take_profit_usd) > 0 ? String(Number(s.take_profit_usd)) : "", loop: s.loop !== false });
  const [dur, setDur] = useState<{ n: string; unit: string }>({ n: "", unit: "forever" });
  const loopMinutes = dur.unit === "forever" || !(Number(dur.n) > 0) ? null : Number(dur.n) * (dur.unit === "sec" ? 1 / 60 : dur.unit === "min" ? 1 : dur.unit === "hours" ? 60 : 1440);
  async function buy() {
    setBusy(true);
    try {
      const r: any = await api(A("/api/allsee"), { method: "POST", json: { assetId: c.assetId, usd: Number(v.usd) || undefined, targetPct: v.pct === "" ? null : Number(v.pct), targetUsd: v.profit === "" ? null : Number(v.profit), loop: v.loop, loopMinutes } });
      onDone(r.view); toast(r.line, /Couldn't/.test(r.line) ? "down" : "up"); setOpen(false);
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  const inp = (k: "usd" | "pct" | "profit", pre: string, post: string, ph: string) => (
    <label className="flex items-center gap-1">{pre}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.replace(/[^\d.]/g, "") })} placeholder={ph} inputMode="decimal"
      className="w-16 rounded border border-line bg-bg px-1.5 py-0.5 text-[11.5px] text-text outline-none focus:border-accent/60" />{post}</label>
  );
  if (!open) return <button onClick={() => setOpen(true)} className="rounded-md border border-accent/50 px-1.5 py-0.5 text-[10.5px] font-semibold text-accent-2 hover:bg-accent/10" title={more ? "Buy another lot (it gets its own sell targets and loop)" : "Buy this coin/stock"}>{more ? "Buy more…" : "Buy…"}</button>;
  return (
    <div className="mt-1 flex w-full flex-wrap items-center gap-2 rounded-lg border border-accent/30 bg-bg-2/70 p-2 text-[11px] text-faint">
      {inp("usd", "Position $", "", "50")}
      {inp("pct", "sell at +", "%", "%")}
      {inp("profit", "and/or $", "profit", "$")}
      <button onClick={() => setV({ ...v, loop: !v.loop })} title="Loop: when it sells, buy it again with the same settings"
        className={cx("rounded border px-1.5 py-0.5 font-semibold", v.loop ? "border-up/50 bg-up/10 text-up" : "border-line text-muted")}>Loop {v.loop ? "on" : "off"}</button>
      {v.loop && <LoopFor dur={dur} setDur={setDur} />}
      <span className="ml-auto flex gap-1">
        <button onClick={buy} disabled={busy} className="rounded-md bg-grad px-2 py-0.5 font-semibold text-bg disabled:opacity-60">{busy ? "…" : `Buy ${c.symbol}${s.real_money ? " (real)" : ""}`}</button>
        <button onClick={() => setOpen(false)} className="rounded-md px-1.5 py-0.5 text-muted hover:text-text">Cancel</button>
      </span>
      <span className="w-full text-[10px]">Sells at whichever comes first: +% or $ profit (leave one empty to use only the other). Your profit-only rule still applies.</span>
    </div>
  );
}

/** Bottom of AllSee: Automate (everything runs on its own) and Loop (everything buys again after selling). */
function MasterSwitches({ s, open, onDone }: { s: any; open: any[]; onDone: (v: any) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const automated = !!s.active && s.auto_buy !== false && !!s.top20_active;
  const scanOpen = open.filter((t) => t.kind !== "top20");
  const looping = s.loop !== false && scanOpen.every((t) => t.loop);
  async function flip(master: "automate" | "loop", on: boolean) {
    setBusy(master);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { master, on } }); onDone(r.view); toast(r.line, "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  const big = (key: "automate" | "loop", on: boolean, label: string, desc: string) => (
    <button onClick={() => flip(key, !on)} disabled={!!busy}
      className={cx("flex flex-1 items-center gap-3 rounded-xl border p-3 text-left transition-colors", on ? "border-up/50 bg-up/10" : "border-line bg-panel hover:border-accent/50")}>
      <span className={cx("relative h-6 w-11 shrink-0 rounded-full border", on ? "border-up/50 bg-up/30" : "border-line bg-panel-2")}>
        <span className="absolute top-0.5 rounded-full bg-text transition-all" style={{ width: 18, height: 18, left: on ? 22 : 2 }} />
      </span>
      <span className="min-w-0">
        <span className={cx("block text-[14px] font-semibold", on ? "text-up" : "text-text")}>{busy === key ? "…" : `${label} ${on ? "ON" : "OFF"}`}</span>
        <span className="block text-[11.5px] text-muted">{desc}</span>
      </span>
    </button>
  );
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      {big("automate", automated, "Automate", "AllSee scans and buys on its own and the Top 20 loop runs, all with the settings above.")}
      {big("loop", looping, "Loop", "Every coin/stock buys again after it sells: the scan, every open holding, and the Top 20.")}
    </div>
  );
}

/** "for __ seconds/minutes/hours/days" or forever: how long a loop keeps buying again. */
function LoopFor({ dur, setDur }: { dur: { n: string; unit: string }; setDur: (d: { n: string; unit: string }) => void }) {
  return (
    <span className="flex items-center gap-1">for
      {dur.unit !== "forever" && <input value={dur.n} onChange={(e) => setDur({ ...dur, n: e.target.value.replace(/[^\d.]/g, "") })} placeholder="2" inputMode="decimal"
        className="w-12 rounded border border-line bg-bg px-1.5 py-0.5 text-[11.5px] text-text outline-none focus:border-accent/60" />}
      <select value={dur.unit} onChange={(e) => setDur({ ...dur, unit: e.target.value })} className="rounded border border-line bg-bg px-1 py-0.5 text-[11px] text-text">
        <option value="forever">forever</option><option value="sec">seconds</option><option value="min">minutes</option><option value="hours">hours</option><option value="days">days</option>
      </select>
    </span>
  );
}
/** On a holding: how long its loop runs (shows the end time; change it). */
function HoldingLoopFor({ trade, onSave }: { trade: any; onSave: (minutes: number | null) => void }) {
  const [dur, setDur] = useState<{ n: string; unit: string }>({ n: "", unit: trade.loop_until ? "hours" : "forever" });
  const [edit, setEdit] = useState(false);
  const m = dur.unit === "forever" || !(Number(dur.n) > 0) ? null : Number(dur.n) * (dur.unit === "sec" ? 1 / 60 : dur.unit === "min" ? 1 : dur.unit === "hours" ? 60 : 1440);
  if (!edit) return <button onClick={() => setEdit(true)} className="text-[10.5px] text-muted underline-offset-2 hover:underline">{trade.loop_until ? `until ${new Date(trade.loop_until).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "forever"}</button>;
  return (
    <span className="flex items-center gap-1"><LoopFor dur={dur} setDur={setDur} />
      <button onClick={() => { onSave(m); setEdit(false); }} className="rounded bg-grad px-1.5 py-0.5 text-[10.5px] font-semibold text-bg">Set</button></span>
  );
}

/** AllSee's own activity bar: P&L graph (with the Profit line for sold trades only) and a live feed of every buy and sell. */
function AllSeeActivity({ data }: { data: any }) {
  const ev: { at: string; kind: "buy" | "sell" | "fail"; text: string; pnl?: number; tag: string }[] = [];
  for (const t of [...data.open, ...data.closed]) {
    const tag = t.kind === "top20" ? "Top 20" : "Scan";
    if (t.status === "failed") { ev.push({ at: t.closed_at ?? t.opened_at, kind: "fail", text: `Didn't buy ${t.symbol}: ${String(t.close_reason ?? "").slice(0, 90)}`, tag }); continue; }
    if (t.entry_px) ev.push({ at: t.opened_at, kind: "buy", text: `Bought ${t.symbol}${t.size_usd ? ` $${Number(t.size_usd)}` : ""} @ ${px(t.entry_px)}${t.loop ? " · loop" : ""}${t.note ? ` · ${t.note}` : ""}`, tag });
    if (t.status === "closed" && t.closed_at) ev.push({ at: t.closed_at, kind: "sell", text: `Sold ${t.symbol}${t.exit_px ? ` @ ${px(t.exit_px)}` : ""} · ${t.close_reason ?? ""}`, pnl: Number(t.pnl ?? 0), tag });
  }
  ev.sort((a, b) => +new Date(b.at) - +new Date(a.at));
  return (
    <div className="grid gap-3 lg:grid-cols-[1.2fr_1fr]">
      <ScopePnlCard key={`allsee-pnl-${INST}`} scope={"allsee" as any} refId={`i${INST}`} title={INST === 1 ? "AllSee" : `AllSee ${INST}`} className="rounded-xl border border-line bg-panel p-3" />
      <div className="flex max-h-[360px] flex-col rounded-xl border border-line bg-panel p-3">
        <div className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold"><span className="size-1.5 rounded-full bg-up pulse-dot" />AllSee activity <span className="text-[11px] font-normal text-faint">live · buys, sells, skips</span></div>
        {!ev.length ? <div className="text-[12px] text-faint">Nothing yet. Turn on Automate (bottom) or the Top 20 loop, or Buy a candidate.</div> : (
          <ol className="min-h-0 flex-1 divide-y divide-line/60 overflow-y-auto text-[12px]">
            {ev.slice(0, 60).map((e, i) => (
              <li key={i} className="flex items-start gap-2 py-1">
                <span className={cx("mt-0.5 w-9 shrink-0 text-[10.5px] font-semibold", e.kind === "buy" ? "text-up" : e.kind === "sell" ? "text-accent-2" : "text-down")}>{e.kind === "buy" ? "BUY" : e.kind === "sell" ? "SELL" : "SKIP"}</span>
                <span className="min-w-0 flex-1 text-muted"><span className="mr-1 rounded bg-panel-2 px-1 text-[10px] text-faint">{e.tag}</span>{e.text}</span>
                {e.pnl !== undefined && <span className={cx("num shrink-0", e.pnl > 0 ? "text-up" : e.pnl < 0 ? "text-down" : "text-muted")}>{e.pnl >= 0 ? "+" : "−"}${Math.abs(e.pnl).toFixed(2)}</span>}
                <span className="w-14 shrink-0 text-right text-[10.5px] text-faint">{ago(e.at)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

const winLabel = (w: number) => (w < 3600 ? `${Math.round(w / 60)}m` : w < 86400 ? `${+(w / 3600).toFixed(1)}h` : `${+(w / 86400).toFixed(1)}d`);
const WINDOWS: [number, string][] = [[300, "5m"], [900, "15m"], [3600, "1h"], [14400, "4h"], [86400, "24h"], [604800, "7d"]];
/** Pick the window every % on the page covers (5m … 7d, or custom). */
function WindowPicker({ win, onPick }: { win: number; onPick: (w: number) => void }) {
  const [custom, setCustom] = useState("");
  const [unit, setUnit] = useState("hours");
  const isPreset = WINDOWS.some(([w]) => w === win);
  const apply = () => { const n = Number(custom); if (n > 0) onPick(Math.round(n * (unit === "min" ? 60 : unit === "hours" ? 3600 : 86400))); };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-1 text-[11px]">
      <span className="text-faint">% change over</span>
      {WINDOWS.map(([w, l]) => <button key={w} onClick={() => onPick(w)} className={cx("rounded px-1.5 py-0.5", win === w ? "bg-accent/20 font-semibold text-accent-2" : "text-muted hover:text-text")}>{l}</button>)}
      <span className={cx("ml-1 flex items-center gap-1 rounded px-1", !isPreset && "bg-accent/20")}>
        <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") apply(); }} placeholder={isPreset ? "custom" : winLabel(win)} inputMode="decimal"
          className="w-14 rounded border border-line bg-bg px-1 py-0.5 text-[11px] text-text outline-none focus:border-accent/60" />
        <select value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded border border-line bg-bg px-1 py-0.5 text-[11px] text-text"><option value="min">min</option><option value="hours">hours</option><option value="days">days</option></select>
        {custom && <button onClick={apply} className="rounded bg-grad px-1.5 py-0.5 font-semibold text-bg">Go</button>}
      </span>
    </div>
  );
}
/** Sell everything AllSee holds now (anything at a loss waits for profit because of your profit-only rule). */
function SellAllButton({ onView }: { onView: (v: any) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!confirm("Sell everything AllSee holds now? (Anything at a loss waits until it's in profit, because of your profit-only rule.)")) return;
    setBusy(true);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { command: "sell all now" } }); if (r.view) onView(r.view); toast(r.reply, /^Sold/.test(r.reply) ? "up" : "down"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className="flex flex-col gap-1"><span className="text-[11px] text-faint">Holdings</span>
      <button onClick={go} disabled={busy} className="rounded-lg border border-down/50 px-3 py-1.5 text-[12px] font-semibold text-down hover:bg-down/10 disabled:opacity-60">{busy ? "Selling…" : "Sell all"}</button>
    </div>
  );
}

/** Rescan (refresh the list without buying) + how often AllSee rescans on its own. */
function RescanBar({ s, onView, onEvery }: { s: any; onView: (v: any) => void; onEvery: (sec: number) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState("");
  const [unit, setUnit] = useState("min");
  const preset = SCAN_EVERY.some(([v]) => v === Number(s.every_sec));
  async function rescan() {
    setBusy(true);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { rescan: true } }); onView(r.view); toast(r.line, "up"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  const applyCustom = () => { const n = Number(custom); if (n > 0) { onEvery(Math.max(15, Math.round(n * (unit === "sec" ? 1 : unit === "min" ? 60 : 3600)))); setCustom(""); } };
  const lastAt = s.last_scan?.at;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-bg-2/50 p-2 text-[11.5px]">
      <button onClick={rescan} disabled={busy} title="Rescan every profitable / strong stock and coin now (doesn't buy anything)"
        className="inline-flex items-center gap-1.5 rounded-md bg-grad px-2.5 py-1 font-semibold text-bg disabled:opacity-60">{busy ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />}Rescan</button>
      <span className="text-faint">rescans every</span>
      <select value={preset ? Number(s.every_sec) : "custom"} onChange={(e) => { if (e.target.value !== "custom") onEvery(Number(e.target.value)); }}
        className="rounded-md border border-line bg-bg px-1.5 py-1 text-[11.5px] text-text">
        {SCAN_EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {!preset && <option value="custom">{Number(s.every_sec) >= 3600 ? `${+(Number(s.every_sec) / 3600).toFixed(2)} h` : Number(s.every_sec) >= 60 ? `${+(Number(s.every_sec) / 60).toFixed(1)} min` : `${s.every_sec} sec`}</option>}
      </select>
      <span className="flex items-center gap-1">
        <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => { if (e.key === "Enter") applyCustom(); }} placeholder="custom" inputMode="decimal"
          className="w-14 rounded border border-line bg-bg px-1 py-0.5 text-[11px] text-text outline-none focus:border-accent/60" />
        <select value={unit} onChange={(e) => setUnit(e.target.value)} className="rounded border border-line bg-bg px-1 py-0.5 text-[11px] text-text"><option value="sec">sec</option><option value="min">min</option><option value="hours">hours</option></select>
        {custom && <button onClick={applyCustom} className="rounded bg-grad px-1.5 py-0.5 font-semibold text-bg">Set</button>}
      </span>
      <span className="ml-auto text-faint">{lastAt ? `last scan ${ago(lastAt)}` : "not scanned yet"}{s.active ? "" : " · AllSee is off, so it only rescans when you press Rescan"}</span>
    </div>
  );
}

/** Foldable "Sell all profitable": shows every holding's profit right now and sells only the ones in profit. */
function SellProfitsButton({ open, onView }: { open: any[]; onView: (v: any) => void }) {
  const toast = useToast();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const rows = open.filter((t) => Number(t.entry_px) > 0 && Number(t.qty) > 0).map((t) => {
    const now = Number(t.last_price), entry = Number(t.entry_px), qty = Number(t.qty);
    return { id: t.id, symbol: t.symbol, tag: t.kind === "top20" ? "Top 20" : "Scan", entry, now, gain: (now - entry) * qty, pct: ((now - entry) / entry) * 100, value: now * qty };
  }).sort((a, b) => b.gain - a.gain);
  const wins = rows.filter((r) => r.gain > 0);
  const total = wins.reduce((a, r) => a + r.gain, 0);
  const all = rows.reduce((a, r) => a + r.gain, 0);
  async function go() {
    if (!wins.length) return;
    setBusy(true);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { command: "sell all profitable" } }); if (r.view) onView(r.view); setResult(r.reply); toast(r.reply, /^Sold/.test(r.reply) ? "up" : "down"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className="relative flex flex-col gap-1"><span className="text-[11px] text-faint">Profits</span>
      <button onClick={() => setShow((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-up/50 px-3 py-1.5 text-[12px] font-semibold text-up hover:bg-up/10">
        Sell profits · {wins.length ? `+$${total.toFixed(2)}` : "none"}<ChevronDown className={cx("size-3.5 transition-transform", show && "rotate-180")} />
      </button>
      {show && (
        <div className="absolute left-0 top-full z-20 mt-1 w-[340px] max-w-[90vw] rounded-xl border border-line bg-panel p-2.5 shadow-xl">
          <div className="mb-1.5 flex items-center justify-between text-[12px]"><span className="font-semibold">Profit on each holding now</span><span className={cx("num", all >= 0 ? "text-up" : "text-down")}>all: {all >= 0 ? "+" : "−"}${Math.abs(all).toFixed(2)}</span></div>
          {!rows.length ? <div className="text-[11.5px] text-faint">AllSee isn't holding anything.</div> : (
            <ol className="max-h-[260px] divide-y divide-line/60 overflow-y-auto text-[11.5px]">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-1">
                  <span className="w-16 shrink-0 font-semibold">{r.symbol}</span>
                  <span className="rounded bg-panel-2 px-1 text-[10px] text-faint">{r.tag}</span>
                  <span className="min-w-0 flex-1 truncate text-faint">{px(r.entry)} → {px(r.now)}</span>
                  <span className={cx("num shrink-0 text-right", r.gain > 0 ? "text-up" : r.gain < 0 ? "text-down" : "text-muted")}>{r.gain >= 0 ? "+" : "−"}${Math.abs(r.gain).toFixed(2)} <span className="text-faint">{r.pct >= 0 ? "+" : ""}{r.pct.toFixed(2)}%</span></span>
                </li>
              ))}
            </ol>
          )}
          <button onClick={go} disabled={busy || !wins.length} className="mt-2 w-full rounded-lg bg-up/15 px-3 py-1.5 text-[12px] font-semibold text-up hover:bg-up/25 disabled:opacity-50">
            {busy ? "Selling…" : wins.length ? `Sell ${wins.length} in profit · +$${total.toFixed(2)}` : "Nothing in profit right now"}
          </button>
          {result && <p className="mt-1.5 rounded-md bg-panel-2 px-2 py-1 text-[11px] text-muted">{result}</p>}
          <p className="mt-1 text-[10.5px] text-faint">Profit = (price now − buy price) × amount, before fees. Holdings at a loss stay open (profit-only rule).</p>
        </div>
      )}
    </div>
  );
}

/** Foldable "Sell holdings": every AllSee holding with its profit now; sell one, a few (tick them) or all of them. */
function SellHoldingsButton({ open, onView }: { open: any[]; onView: (v: any) => void }) {
  const toast = useToast();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [result, setResult] = useState("");
  const rows = open.filter((t) => Number(t.qty) > 0).map((t) => {
    const now = Number(t.last_price), entry = Number(t.entry_px), qty = Number(t.qty);
    return { id: Number(t.id), symbol: t.symbol, tag: t.kind === "top20" ? "Top" : "Scan", value: now * qty, gain: entry > 0 ? (now - entry) * qty : 0, pct: entry > 0 ? ((now - entry) / entry) * 100 : 0, wait: t.wait_reason as string | null };
  }).sort((a, b) => b.value - a.value);
  const total = rows.reduce((a, r) => a + r.value, 0);
  async function sell(ids: number[], key: string) {
    if (!ids.length) return;
    setBusy(key);
    try {
      const r: any = await api(A("/api/allsee"), { method: "POST", json: { sellTradeIds: ids } });
      if (r.view) onView(r.view); setResult(r.reply); setPick(new Set());
      toast(r.reply, /^Sold/.test(r.reply) ? "up" : "down");
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  const flip = (id: number) => setPick((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="relative flex flex-col gap-1"><span className="text-[11px] text-faint">Holdings</span>
      <button onClick={() => setShow((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-text hover:bg-panel-2">
        Sell holdings · {rows.length}<ChevronDown className={cx("size-3.5 transition-transform", show && "rotate-180")} />
      </button>
      {show && (
        <div className="absolute left-0 top-full z-40 mt-1 w-[380px] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-panel p-2.5 shadow-xl">
          <div className="mb-1.5 flex items-center justify-between text-[12px]"><span className="font-semibold">Your AllSee holdings</span><span className="num text-muted">worth ${total.toFixed(2)}</span></div>
          {!rows.length ? <div className="text-[11.5px] text-faint">AllSee isn't holding anything.</div> : (
            <ol className="max-h-[280px] divide-y divide-line/60 overflow-y-auto text-[11.5px]">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 py-1" title={r.wait ? `Waiting to sell: ${r.wait}` : undefined}>
                  <input type="checkbox" checked={pick.has(r.id)} onChange={() => flip(r.id)} className="accent-[var(--color-accent)]" aria-label={`Pick ${r.symbol}`} />
                  <span className="w-16 shrink-0 truncate font-semibold">{r.symbol}</span>
                  <span className="rounded bg-panel-2 px-1 text-[10px] text-faint">{r.tag}</span>
                  <span className="num text-faint">${r.value.toFixed(2)}</span>
                  <span className={cx("num ml-auto shrink-0", r.gain > 0 ? "text-up" : r.gain < 0 ? "text-down" : "text-muted")}>{r.gain >= 0 ? "+" : "−"}${Math.abs(r.gain).toFixed(2)} <span className="text-faint">{r.pct >= 0 ? "+" : ""}{r.pct.toFixed(2)}%</span></span>
                  <button onClick={() => sell([r.id], `one-${r.id}`)} disabled={!!busy} className="shrink-0 rounded-md border border-line px-1.5 py-0.5 text-[10.5px] font-semibold hover:border-accent/50 hover:text-accent-2 disabled:opacity-50">{busy === `one-${r.id}` ? "…" : "Sell"}</button>
                  {r.wait && <span className="w-full pl-6 text-[10px] text-warn">Waiting to sell: {r.wait.length > 110 ? `${r.wait.slice(0, 110)}…` : r.wait}</span>}
                </li>
              ))}
            </ol>
          )}
          {rows.length > 0 && (
            <div className="mt-2 flex gap-2">
              <button onClick={() => sell([...pick], "picked")} disabled={!!busy || !pick.size} className="flex-1 rounded-lg bg-accent/20 px-3 py-1.5 text-[12px] font-semibold text-accent-2 hover:bg-accent/30 disabled:opacity-50">{busy === "picked" ? "Selling…" : pick.size ? `Sell ${pick.size} picked` : "Tick holdings to sell"}</button>
              <button onClick={() => setPick(pick.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} className="rounded-lg border border-line px-2 py-1.5 text-[11.5px] text-muted hover:text-text">{pick.size === rows.length ? "None" : "Pick all"}</button>
            </div>
          )}
          {result && <p className="mt-1.5 rounded-md bg-panel-2 px-2 py-1 text-[11px] text-muted">{result}</p>}
          <p className="mt-1 text-[10.5px] text-faint">Sells right away. Anything at a loss waits and sells as soon as it&apos;s in profit (your profit-only rule).</p>
        </div>
      )}
    </div>
  );
}

/** AllSee's e-wallets: take AllSee profit as cash, see which e-wallets get AllSee money, create one, and add an AllSee profit rule. */
function AllSeeTakeProfit({ inst }: { inst: number }) {
  const toast = useToast();
  const ew = useApi<any>("/api/e-wallets", { refreshMs: 30_000 });
  const wallets: any[] = ew.data?.wallets ?? [];
  const [name, setName] = useState(""), [pct, setPct] = useState("20"), [to, setTo] = useState(""), [busy, setBusy] = useState<string | null>(null);
  const allseeRules = (w: any) => w.rules.filter((r: any) => r.active && (r.scope === "all" || (r.scope === "source" && r.scope_ref === "allsee")));
  const mine = wallets.filter((w) => allseeRules(w).length || w.from_allsee > 0);
  const target = to || wallets[0]?.id || "";
  async function run(key: string, fn: () => Promise<any>, msg: string) {
    setBusy(key);
    try { await fn(); toast(msg, "up"); ew.refresh(); } catch (e: any) { toast(e.message, "down"); } finally { setBusy(null); }
  }
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <TakeProfit wallets={wallets} allsee={inst} compact onDone={() => ew.refresh()} />
      <section className="rounded-xl border border-line bg-panel p-3">
        <div className="mb-1.5 flex items-center gap-2 text-[13px] font-semibold">AllSee e-wallets <Link href="/e-wallets" className="ml-auto text-[11px] font-normal text-accent-2 hover:underline">All e-wallets →</Link></div>
        {!ew.data ? <div className="text-[12px] text-faint">Loading…</div> : !mine.length ? (
          <div className="text-[12px] text-faint">{wallets.length ? "None of your e-wallets get AllSee money yet. Add a rule below, or press Take." : "No e-wallets yet. Create one below (or type “create an e-wallet called Savings” in the AllSee box)."}</div>
        ) : (
          <ol className="space-y-1.5 text-[12px]">
            {mine.map((w) => {
              const prog = w.goal_usd ? Math.min(100, ((w.balance + w.earmarked) / w.goal_usd) * 100) : null;
              return (
                <li key={w.id} className="rounded-lg border border-line/70 px-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{w.name}</span>
                    <span className="num ml-auto">${w.balance.toFixed(2)}</span>
                  </div>
                  <div className="text-[11px] text-muted">
                    {w.from_allsee > 0 ? <span className="text-up">${w.from_allsee.toFixed(2)} from AllSee</span> : "nothing from AllSee yet"}
                    {allseeRules(w).length > 0 && <> · gets {allseeRules(w).map((r: any) => `${r.percent}% of ${r.scope === "all" ? "all profits" : "AllSee profits"}`).join(", ")}</>}
                  </div>
                  {prog != null && <div className="mt-1 h-1 rounded-full bg-panel-2"><div className="h-1 rounded-full bg-grad" style={{ width: `${prog}%` }} /></div>}
                </li>
              );
            })}
          </ol>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-line pt-2 text-[12px]">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New e-wallet name" className="w-36 rounded-md border border-line bg-bg px-2 py-1 text-[12px] outline-none focus:border-accent/60" />
          <button onClick={() => name.trim() && run("create", () => api("/api/e-wallets", { method: "POST", json: { name: name.trim() } }).then(() => setName("")), `E-wallet “${name.trim()}” created`)} disabled={!!busy || !name.trim()} className="rounded-md bg-grad px-2 py-1 font-semibold text-bg disabled:opacity-50">Create</button>
        </div>
        {wallets.length > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px]">
            <span className="text-muted">Send</span>
            <input value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className="w-12 rounded-md border border-line bg-bg px-1.5 py-1 text-[12px]" />
            <span className="text-muted">% of every AllSee profit to</span>
            <select value={target} onChange={(e) => setTo(e.target.value)} className="rounded-md border border-line bg-bg px-1.5 py-1 text-[12px]">{wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
            <button onClick={() => run("rule", () => api("/api/e-wallets/rules", { method: "POST", json: { walletId: target, percent: Number(pct), scope: "source", scopeRef: "allsee", scopeLabel: "AllSee" } }), `${pct}% of AllSee profits now go to ${wallets.find((w) => w.id === target)?.name}`)}
              disabled={!!busy || !(Number(pct) > 0 && Number(pct) <= 100)} className="rounded-md border border-accent/50 px-2 py-1 font-semibold text-accent-2 hover:bg-accent/10 disabled:opacity-50">Add rule</button>
          </div>
        )}
      </section>
    </div>
  );
}

/** Jump in button: opens the Jump in panel (paper → real money), or shows that this AllSee is on real money. */
function AllSeeJumpIn({ s, onPatch, open, onToggle }: { s: any; onPatch: (b: any, msg?: string) => void; open: boolean; onToggle: () => void }) {
  if (s.real_money) return (
    <button onClick={onToggle} title="This AllSee trades REAL money. Open to see it or go back to paper."
      className="inline-flex items-center gap-1.5 rounded-lg border border-down/60 bg-down/10 px-3 py-1.5 text-[12.5px] font-semibold text-down hover:bg-down/20"><Rocket className="size-3.5" />Real money{open ? " ▴" : " ▾"}</button>
  );
  return (
    <button onClick={onToggle} aria-expanded={open} title="Jump in: see what this AllSee does on paper, then switch it to real money and keep it running"
      className={cx("inline-flex items-center gap-1.5 rounded-lg border border-warn/50 px-3 py-1.5 text-[12.5px] font-semibold text-warn hover:bg-warn/10", open && "bg-warn/10")}><Rocket className="size-3.5" />Jump in{open ? " ▴" : " ▾"}</button>
  );
}

/**
 * Jump in panel: everything this AllSee is doing on paper (loops, trades, scans of profitable and watched coins/stocks),
 * whether real money is ready, and one button that switches it to real money and keeps it all running.
 */
function JumpInPanel({ data, owner, name, onPatch, onClose }: { data: any; owner: boolean; name: string; onPatch: (b: any, msg?: string) => void; onClose: () => void }) {
  const s = data.settings;
  const rm = useApi<any>(owner ? "/api/admin/real-money" : null).data;
  const live = !!rm?.flags?.some((f: any) => (f.key === "live_crypto_trading" || f.key === "live_brokerage_trading") && f.enabled);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [each, setEach] = useState(String(Number(s.trade_usd)));
  const [topEach, setTopEach] = useState(String(Number(s.top20_usd ?? 100)));
  const [maxOpen, setMaxOpen] = useState(String(Number(s.max_open ?? 10)));
  const [budget, setBudget] = useState(String(Number(s.budget_usd ?? 1000)));
  const [scanOn, setScanOn] = useState(!!s.active || (!s.active && !s.top20_active));
  const [topOn, setTopOn] = useState(!!s.top20_active);
  const [loopOn, setLoopOn] = useState(s.loop !== false);
  const [nudge, setNudge] = useState(0);
  const [sizes, setSizes] = useState<Record<string, string>>({});
  const open: any[] = data.open ?? [];
  const value = open.reduce((a, t) => a + Number(t.last_price) * Number(t.qty ?? 0), 0);
  const unreal = open.reduce((a, t) => a + (Number(t.last_price) - Number(t.entry_px)) * Number(t.qty ?? 0), 0);
  const loopRows = open.filter((t) => t.loop);
  const top: any[] = (s.last_scan?.top ?? []).slice(0, 8);
  const held = new Set(open.map((t) => t.asset_id));
  const ready = { sw: live, twoFa: !!rm?.twoFactor, acct: (rm?.liveAccounts?.length ?? 0) > 0 };
  const missing = [!ready.sw, !ready.twoFa, !ready.acct].filter(Boolean).length;
  const allReady = owner && missing === 0;
  const n = (v: string, d: number) => (Number(v) > 0 ? Number(v) : d);
  const eachN = n(each, Number(s.trade_usd)), topN = n(topEach, Number(s.top20_usd ?? 100)), maxN = Math.round(n(maxOpen, Number(s.max_open ?? 10))), budN = n(budget, Number(s.budget_usd ?? 1000));
  const topCount = Number(s.top_coins ?? 10) + Number(s.top_stocks ?? 10);
  const scanMax = scanOn ? Math.min(budN, maxN * eachN) : 0, topMax = topOn ? topCount * topN : 0;
  const atOnce = scanMax + topMax;
  const go = () => {
    if (!allReady) { setNudge((x) => x + 1); return; }
    if (!confirm(`Switch “${name}” to REAL money and keep it running?\n\n${scanOn ? `• Scan: $${eachN} per buy, up to ${maxN} holdings, $${budN} budget\n` : "• Scan: off\n"}${topOn ? `• Top loop: $${topN} per coin/stock (${topCount} on the list)\n` : "• Top loop: off\n"}• Loop re-buys: ${loopOn ? "on" : "off"}\n• At most about $${atOnce.toFixed(0)} of real money in play at once.\n\nPaper holdings stay on paper and still sell at their targets. Your limits, 2FA and profit-only rule apply.`)) return;
    const body: any = { realMoney: true, tradeUsd: eachN, top20Usd: topN, maxOpen: maxN, budgetUsd: budN, active: scanOn, top20Active: topOn, loop: loopOn };
    const ls = Object.fromEntries(Object.entries(sizes).filter(([, v]) => Number(v) >= 1).map(([k, v]) => [k, Number(v)]));
    if (Object.keys(ls).length) body.loopSizes = ls;
    onPatch(body, `Jumped in: ${name} now trades real money and keeps running`);
    onClose();
  };
  const tick = (ok: boolean, label: string, href?: string) => <li className="flex items-center gap-1.5">{ok ? "✅" : "❌"} {href && !ok ? <Link href={href} className="underline hover:text-text">{label}</Link> : label}</li>;
  const steps = () => (
    <div className="mt-3 flex items-center gap-1.5 text-[11.5px]">
      {(["See it", "Amounts", "Confirm"] as const).map((l, i) => {
        const k = (i + 1) as 1 | 2 | 3, on = step === k, done = step > k;
        return (
          <div key={l} className="flex flex-1 items-center gap-1.5">
            <button onClick={() => setStep(k)} className={cx("flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold transition-colors duration-300", on ? "bg-warn text-black" : done ? "bg-warn/20 text-warn" : "bg-panel-2 text-faint hover:text-text")}>
              <span className={cx("grid size-4 place-items-center rounded-full text-[10px]", on ? "bg-black/20" : "bg-black/10")}>{done ? "✓" : k}</span>{l}
            </button>
            {k < 3 && <div className="h-px flex-1 overflow-hidden bg-line"><div className="h-full bg-warn transition-all duration-500 ease-out" style={{ width: done ? "100%" : "0%" }} /></div>}
          </div>
        );
      })}
    </div>
  );
  const field = ({ label, v, set, hint, unit = "$" }: { label: string; v: string; set: (x: string) => void; hint?: string; unit?: string }) => (
    <label className="block text-[11px] text-muted">{label}
      <span className="mt-0.5 flex items-center gap-1">{unit === "$" && <span>$</span>}<input value={v} onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className="w-24 rounded-md border border-line bg-bg px-2 py-1 text-[13px] text-text focus:border-warn/60 focus:outline-none" />{unit !== "$" && <span>{unit}</span>}</span>
      {hint && <span className="mt-0.5 block text-[10.5px] text-faint">{hint}</span>}
    </label>
  );
  const toggle = ({ on, set, label }: { on: boolean; set: (b: boolean) => void; label: string }) => (
    <button type="button" onClick={() => set(!on)} className="flex items-center gap-2 text-[12.5px] font-semibold">
      <span className={cx("relative h-4 w-7 rounded-full transition-colors duration-200", on ? "bg-warn" : "bg-panel-2 ring-1 ring-line")}><span className={cx("absolute top-0.5 size-3 rounded-full bg-white shadow transition-all duration-200", on ? "left-3.5" : "left-0.5")} /></span>{label}
    </button>
  );
  return (
    <section className="fade-up rounded-2xl border border-warn/40 bg-warn/[0.04] p-4">
      <div className="flex items-center gap-2">
        <Rocket className="size-4 text-warn" />
        <div className="text-[14px] font-semibold">Jump in · {name}: paper → real money</div>
        <button onClick={onClose} className="ml-auto rounded-md px-1.5 text-faint hover:text-text" aria-label="Close">✕</button>
      </div>
      {s.real_money ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-down/40 bg-down/10 p-3 text-[12.5px]">
          <span className="font-semibold text-down">{name} is trading REAL money: ${Number(s.trade_usd)} per scan buy{s.top20_active ? `, $${Number(s.top20_usd)} per Top loop buy` : ""}.</span>
          <button onClick={() => { if (confirm(`Move ${name} back to paper? Real holdings stay in your live account and still sell at their targets.`)) { onPatch({ realMoney: false }, `${name} is back on paper money`); onClose(); } }} className="ml-auto rounded-lg border border-line px-3 py-1.5 font-semibold hover:bg-panel-2">Back to paper</button>
        </div>
      ) : steps()}

      {(s.real_money || step === 1) && (
        <div key="s1" className="fade-up">
          <p className="mt-3 text-[12px] text-muted">Here&apos;s what {name} is doing on {s.real_money ? "REAL money" : "paper"} right now.{!s.real_money && " Next you pick how much real money each loop uses."}</p>
          <div className="mt-2 grid gap-3 lg:grid-cols-3">
            <div className="rounded-xl border border-line bg-panel p-3 text-[12px]">
              <div className="mb-1 font-semibold">Loops</div>
              <ul className="space-y-0.5 text-muted">
                <li><span className={s.top20_active ? "text-up" : "text-faint"}>●</span> Top loop {s.top20_active ? <>on: top {Number(s.top_coins ?? 10)} coins + {Number(s.top_stocks ?? 10)} stocks · ${Number(s.top20_usd)} each · sell at +{Number(s.top20_tp_pct)}% · buys again</> : "off"}</li>
                <li><span className={s.active ? "text-up" : "text-faint"}>●</span> Scan {s.active ? <>on: every {Number(s.every_sec) >= 60 ? `${Number(s.every_sec) / 60} min` : `${s.every_sec} sec`} · ${Number(s.trade_usd)} each · sell at +{Number(s.take_profit_pct)}%{Number(s.take_profit_usd) > 0 ? ` or $${Number(s.take_profit_usd)} profit` : ""}</> : "off (Manual scan only)"}</li>
                <li><span className={loopRows.length ? "text-up" : "text-faint"}>●</span> {loopRows.length} holding{loopRows.length === 1 ? "" : "s"} on loop (sell → buy again){s.loop === false ? " · Loop is off" : ""}</li>
              </ul>
            </div>
            <div className="rounded-xl border border-line bg-panel p-3 text-[12px]">
              <div className="mb-1 font-semibold">Trades</div>
              <div className="text-muted">Holding <b className="text-text">{open.length}</b> · worth ${value.toFixed(2)} · <span className={unreal >= 0 ? "text-up" : "text-down"}>{unreal >= 0 ? "+" : "−"}${Math.abs(unreal).toFixed(2)}</span> open</div>
              {(data.frames ?? []).map((f: any) => <div key={f.label} className="text-muted">Sold {f.label === "all" ? "all time" : `last ${f.label}`}: <span className={f.profit >= 0 ? "text-up" : "text-down"}>{money(f.profit)}</span> · {f.wins}/{f.closed} won</div>)}
            </div>
            <div className="rounded-xl border border-line bg-panel p-3 text-[12px]">
              <div className="mb-1 font-semibold">Scans · profitable &amp; watched</div>
              {!top.length ? <div className="text-faint">Press Scan now to see what it finds.</div> : (
                <ol className="space-y-0.5">{top.map((c) => (
                  <li key={c.assetId} className="flex items-center gap-1.5">
                    <span className="w-16 truncate font-semibold">{c.symbol}</span>
                    <span className={Number(c.change24h) >= 0 ? "text-up" : "text-down"}>{Number(c.change24h) >= 0 ? "+" : ""}{Number(c.change24h ?? 0).toFixed(1)}%</span>
                    <span className="text-faint">score {Number(c.score).toFixed(1)}</span>
                    <span className={cx("ml-auto rounded px-1 text-[10px]", held.has(c.assetId) ? "bg-up/15 text-up" : "bg-panel-2 text-faint")}>{held.has(c.assetId) ? "Holding" : "Watching"}</span>
                  </li>
                ))}</ol>
              )}
            </div>
          </div>
          {!s.real_money && <div className="mt-3 flex justify-end"><button onClick={() => setStep(2)} className="rounded-lg bg-warn px-4 py-2 text-[12.5px] font-semibold text-black shadow-[0_0_18px_rgba(242,184,75,0.35)] transition hover:brightness-110 active:scale-[0.98]">Next: set amounts →</button></div>}
        </div>
      )}

      {!s.real_money && step === 2 && (
        <div key="s2" className="fade-up mt-3 space-y-3">
          <div className="grid gap-3 lg:grid-cols-2">
            <div className={cx("rounded-xl border bg-panel p-3 transition-colors duration-300", scanOn ? "border-warn/40" : "border-line opacity-70")}>
              {toggle({ on: scanOn, set: setScanOn, label: "Scan loop on real money" })}
              <p className="mt-1 text-[11px] text-faint">Finds coins/stocks every {Number(s.every_sec) >= 60 ? `${Number(s.every_sec) / 60} min` : `${s.every_sec} sec`}, buys, sells at +{Number(s.take_profit_pct)}%.</p>
              {scanOn && <div className="fade-up mt-2 grid grid-cols-3 gap-2">
                {field({ label: "Per buy", v: each, set: setEach })}
                {field({ label: "Max holdings", v: maxOpen, set: setMaxOpen, unit: "at once" })}
                {field({ label: "Total budget", v: budget, set: setBudget })}
              </div>}
            </div>
            <div className={cx("rounded-xl border bg-panel p-3 transition-colors duration-300", topOn ? "border-warn/40" : "border-line opacity-70")}>
              {toggle({ on: topOn, set: setTopOn, label: "Top loop on real money" })}
              <p className="mt-1 text-[11px] text-faint">Holds the top {Number(s.top_coins ?? 10)} coins + {Number(s.top_stocks ?? 10)} stocks; each sells at +{Number(s.top20_tp_pct ?? 0.02)}% and buys again.</p>
              {topOn && <div className="fade-up mt-2">{field({ label: "Per coin/stock", v: topEach, set: setTopEach, hint: `${topCount} on the list → up to $${(topCount * topN).toFixed(0)}` })}</div>}
            </div>
          </div>
          <div className="rounded-xl border border-line bg-panel p-3">
            {toggle({ on: loopOn, set: setLoopOn, label: "Loop re-buys (sell → buy again)" })}
            {loopRows.length > 0 && (
              <div className="mt-2">
                <div className="text-[11px] text-faint">Holdings on loop now: they finish on paper, then each buys again with real money at its own amount (edit any):</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">{loopRows.slice(0, 24).map((t) => {
                  const top20 = t.kind === "top20", def = top20 ? topN : (Number(t.size_usd) || eachN);
                  return (
                    <span key={t.id} className="inline-flex items-center gap-1 rounded-md bg-panel-2 px-2 py-0.5 text-[11px]"><b>{t.symbol}</b>
                      {top20 ? <span className="text-warn">${topN.toFixed(0)} <span className="text-faint">(Top loop)</span></span> : (
                        <span className="flex items-center text-faint">$<input value={sizes[t.id] ?? String(def)} onChange={(e) => { const v = e.target.value.replace(/[^\d.]/g, ""); setSizes((m) => ({ ...m, [t.id]: v })); }} inputMode="decimal" className="w-12 bg-transparent text-warn focus:outline-none" aria-label={`${t.symbol} re-buy amount`} /></span>
                      )}
                    </span>
                  );
                })}{loopRows.length > 24 && <span className="text-[11px] text-faint">+{loopRows.length - 24} more</span>}</div>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn/[0.06] p-3 text-[12.5px]">
            <div>Real money in play at once: <b className="text-warn tabular-nums transition-all">up to ${atOnce.toFixed(0)}</b>
              <div className="text-[11px] text-faint">{scanOn ? `Scan $${scanMax.toFixed(0)}` : "Scan off"} · {topOn ? `Top loop $${topMax.toFixed(0)}` : "Top loop off"}</div></div>
            <button onClick={() => setStep(1)} className="ml-auto rounded-lg border border-line px-3 py-1.5 font-semibold hover:bg-panel-2">← Back</button>
            <button onClick={() => setStep(3)} disabled={!scanOn && !topOn} className="rounded-lg bg-warn px-4 py-2 font-semibold text-black shadow-[0_0_18px_rgba(242,184,75,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:bg-panel-2 disabled:text-faint disabled:shadow-none">Next: confirm →</button>
          </div>
        </div>
      )}

      {!s.real_money && step === 3 && (
        <div key="s3" className="fade-up mt-3 grid gap-3 lg:grid-cols-[1fr_1.2fr]">
          <div key={nudge} className={cx("rounded-xl border bg-panel p-3 text-[12px]", nudge && missing ? "fade-up border-down/60" : "border-line")}>
            <div className="mb-1 font-semibold">Real money ready?</div>
            {!owner ? <p className="text-muted">Real money is for the account owner only.</p> : (
              <ul className="space-y-1 text-muted">
                {tick(ready.sw, "Real money switch on (top of this page)")}
                {tick(ready.twoFa, "Two-factor authentication", "/settings?tab=security")}
                {tick(ready.acct, "A connected real account", "/wallet")}
              </ul>
            )}
            {nudge > 0 && missing > 0 && <p className="mt-2 text-[11.5px] text-down">Finish the ❌ step{missing === 1 ? "" : "s"} above first, then press the button again.</p>}
          </div>
          <div className="rounded-xl border border-line bg-panel p-3 text-[12px]">
            <div className="mb-1 font-semibold">What changes</div>
            <ul className="space-y-0.5 text-muted">
              <li>• Scan: {scanOn ? <b className="text-text">${eachN} per buy · up to {maxN} at once · ${budN} budget</b> : "off"}</li>
              <li>• Top loop: {topOn ? <b className="text-text">${topN} per coin/stock ({topCount})</b> : "off"}</li>
              <li>• Loop re-buys: <b className="text-text">{loopOn ? "on" : "off"}</b></li>
              <li>• Up to <b className="text-warn">${atOnce.toFixed(0)}</b> real money in play at once</li>
              <li className="text-faint">Paper holdings stay on paper and finish their sells. Your limits, 2FA and profit-only rule apply.</li>
            </ul>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button onClick={() => setStep(2)} className="rounded-lg border border-line px-3 py-2 text-[12.5px] font-semibold hover:bg-panel-2">← Back</button>
              <button onClick={go} title={allReady ? "Switch to real money" : "Finish the checklist first"}
                className={cx("ml-auto inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition active:scale-[0.98]",
                  allReady ? "bg-warn text-black shadow-[0_0_22px_rgba(242,184,75,0.45)] hover:brightness-110" : "border border-warn/60 bg-transparent text-warn hover:bg-warn/10")}>
                <Rocket className="size-4" />{allReady ? "Switch to real money & continue" : `Finish ${missing} step${missing === 1 ? "" : "s"} first`}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/** Sell everything: every holding in this AllSee right now, profits AND holdings at a loss (you confirm the loss first). */
function SellEverythingButton({ open, onView }: { open: any[]; onView: (v: any) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const rows = open.filter((t) => Number(t.qty) > 0 && Number(t.entry_px) > 0);
  const pnl = rows.reduce((a, t) => a + (Number(t.last_price) - Number(t.entry_px)) * Number(t.qty), 0);
  const losers = rows.filter((t) => Number(t.last_price) < Number(t.entry_px)).length;
  async function go() {
    if (!rows.length) return toast("Nothing to sell", "down");
    if (!confirm(`Sell EVERYTHING this AllSee holds now (${rows.length} holding${rows.length === 1 ? "" : "s"})?\n\nThat's profits and holdings: ${losers} ${losers === 1 ? "is" : "are"} at a loss, so this locks in about ${pnl >= 0 ? "+" : "−"}$${Math.abs(pnl).toFixed(2)} before fees. Your profit-only rule is skipped for this one sale only.`)) return;
    setBusy(true);
    try { const r: any = await api(A("/api/allsee"), { method: "POST", json: { sellEverything: true } }); if (r.view) onView(r.view); toast(r.reply, /^Sold/.test(r.reply) ? "up" : "down"); }
    catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <div className="flex flex-col gap-1"><span className="text-[11px] text-faint">Everything</span>
      <button onClick={go} disabled={busy || !rows.length} title="Sell every holding now, in profit or not (profit-only rule skipped for this sale)"
        className="rounded-lg bg-down/80 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-down disabled:opacity-50">{busy ? "Selling…" : `Sell everything${rows.length ? ` · ${pnl >= 0 ? "+" : "−"}$${Math.abs(pnl).toFixed(2)}` : ""}`}</button>
    </div>
  );
}
