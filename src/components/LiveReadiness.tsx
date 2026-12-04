"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle, PartyPopper } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

const BYO = new Set(["alpaca_trading", "tradier", "coinbase_advanced", "kraken", "gemini", "bitstamp", "cryptocom", "binance_us", "okx_us"]);

/**
 * Inside a broker/exchange card on its 💵 Real money tab: every step to real-money trading with this provider, ticked
 * off live — keys saved, keys tested, trading account connected, Real money switch, 2FA. When all pass it shows
 * "100% connected" and notifies once; until then it says what's next, with a button for each step.
 */
export function LiveReadiness({ p, keys, onTest, testing }: { p: any; keys: any[]; onTest: () => void; testing: boolean }) {
  const toast = useToast();
  const accts = useApi<any>("/api/wallet/accounts", { refreshMs: 20_000 });
  const rd = useApi<any>("/api/real-money/status", { refreshMs: 20_000 });
  const [connecting, setConnecting] = useState(false);
  const live = keys.filter((k) => k.environment === "production");
  const saved = live.length > 0;
  const tested = saved && live.every((k) => k.status === "connected");
  const acct = (accts.data?.accounts ?? []).find((a: any) => a.provider_id === p.id && a.status === "active" && a.environment !== "sandbox");
  const stock = p.category === "stock_execution";
  const switchOn = rd.data ? (stock ? rd.data.liveStocks : rd.data.liveCrypto) : false;
  const twoFa = !!rd.data?.twoFactor;
  const canConnect = BYO.has(p.id);
  async function connect() {
    setConnecting(true);
    try { await api("/api/wallet/accounts", { method: "POST", json: { type: "byo_broker", providerId: p.id, environment: "production" } }); toast(`${p.name} live account connected`, "up"); accts.refresh(); }
    catch (e: any) { toast(e.message, "down"); } finally { setConnecting(false); }
  }
  const steps: { ok: boolean; text: string; action?: React.ReactNode }[] = [
    { ok: saved, text: "Live keys saved (💵 Real money tab)", action: <span className="text-faint">paste them above and press Save</span> },
    { ok: tested, text: "Live keys tested OK", action: <button onClick={onTest} disabled={!saved || testing} className="text-accent-2 hover:underline disabled:opacity-50">{testing ? "Testing…" : "Test my keys"}</button> },
    { ok: !!acct, text: acct ? `Trading account connected: ${acct.label}` : "Trading account connected (so orders have somewhere to go)",
      action: canConnect ? <button onClick={connect} disabled={!tested || connecting} className="text-accent-2 hover:underline disabled:opacity-50">{connecting ? "Connecting…" : "Connect it now"}</button> : <Link href="/wallet" className="text-accent-2 hover:underline">Wallet & Funding</Link> },
    { ok: twoFa, text: "2FA on (Google Authenticator)", action: <Link href="/settings" className="text-accent-2 hover:underline">Turn on</Link> },
    { ok: switchOn, text: `Real money switch on for ${stock ? "stocks" : "crypto"}`, action: <span className="text-faint">flip PAPER ⇄ REAL MONEY in the top bar</span> },
  ];
  const done = steps.filter((s) => s.ok).length, all = done === steps.length;
  // Notify once when this provider becomes fully ready.
  const said = useRef(false);
  useEffect(() => {
    if (!all || said.current || !rd.data || !accts.data) return;
    said.current = true;
    const k = `merod-ready-${p.id}`;
    try { if (localStorage.getItem(k) === "1") return; localStorage.setItem(k, "1"); } catch { /* ignore */ }
    toast(`🎉 ${p.name} is 100% connected — real-money trading is ready`, "up");
  }, [all, rd.data, accts.data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!accts.data || !rd.data) return <div className="h-16 animate-pulse rounded-lg bg-panel-2" />;
  return all ? (
    <div className="rounded-xl border-2 border-up/60 bg-up/10 px-3 py-2.5 text-[12.5px]">
      <div className="flex items-center gap-2 font-semibold text-up"><PartyPopper className="size-4" /> 100% connected — ready for real-money trading</div>
      <p className="mt-0.5 text-muted">Keys tested, {acct?.label} connected, Real money switch on and 2FA on. Real {stock ? "stock" : "crypto"} trades now go to your {p.name} account{p.id === "alpaca_trading" ? " and show on alpaca.markets" : ""}. Use <b className="text-text">Jump in</b> to move paper bots to real money.</p>
    </div>
  ) : (
    <div className="rounded-xl border border-warn/40 bg-bg-2/60 px-3 py-2.5 text-[12.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">Real-money trading with {p.name}: {done}/{steps.length} done</span>
        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-panel-2"><span className="block h-full bg-warn" style={{ width: `${(done / steps.length) * 100}%` }} /></span>
      </div>
      <ul className="mt-1.5 space-y-1">
        {steps.map((s) => (
          <li key={s.text} className="flex flex-wrap items-center gap-1.5">
            {s.ok ? <CheckCircle2 className="size-3.5 text-up" /> : <Circle className="size-3.5 text-faint" />}
            <span className={cx(s.ok ? "text-muted" : "text-text")}>{s.text}</span>
            {!s.ok && s.action && <span className="text-[11.5px]">· {s.action}</span>}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11.5px] text-faint">Next: {steps.find((s) => !s.ok)?.text.toLowerCase()}.</p>
    </div>
  );
}
