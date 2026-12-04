"use client";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useToast } from "@/components/ui";
import { cx } from "@/components/ui";
import { MoneyBadge } from "@/components/MoneyBadge";

const EXCHANGES = new Set(["coinbase_advanced", "kraken", "gemini", "bitstamp", "cryptocom", "binance_us", "okx_us"]);
type St = "ok" | "warn" | "no" | "wait";

/**
 * "Is my real money set up?" — one card that answers it: your own Alpaca live keys and account (real stocks), your real
 * crypto exchange/wallet (where real crypto profit lands), the Real money switches and 2FA. Paper set-ups listed apart.
 */
export function RealMoneyStatus() {
  const keys = useApi<any>("/api/me/keys");
  const accts = useApi<any>("/api/wallet/accounts");
  const rdq = useApi<any>("/api/real-money/status");
  const toast = useToast();
  const [fixing, setFixing] = useState(false);
  const [fixMsg, setFixMsg] = useState<string | null>(null);
  const rd = rdq.data;
  if (!keys.data || !accts.data) return <div className="h-28 animate-pulse rounded-2xl bg-panel-2" />;
  const k: any[] = keys.data.keys ?? [];
  const all: any[] = (accts.data.accounts ?? []).filter((a: any) => a.status === "active" && a.kind !== "paper");
  const real = all.filter((a) => a.environment !== "sandbox" && !a.watch_only);
  const paperBroker = all.filter((a) => a.environment === "sandbox");
  const watch = all.filter((a) => a.watch_only);
  const alpacaKey = (env: string) => k.filter((x) => x.provider_id === "alpaca_trading" && x.environment === env);
  const liveKeys = alpacaKey("production"), paperKeys = alpacaKey("sandbox");
  const liveKeyOk = liveKeys.some((x) => x.status === "connected");
  const alpacaReal = real.find((a) => a.provider_id === "alpaca_trading");
  const alpacaPaper = paperBroker.find((a) => a.provider_id === "alpaca_trading");
  const cryptoReal = real.filter((a) => (a.kind === "brokerage" && EXCHANGES.has(a.provider_id)) || a.kind === "wallet");

  /** One click: test the Alpaca live keys, then link the live trading account. */
  async function testAndConnect() {
    setFixing(true); setFixMsg(null);
    try {
      const t: any = await api("/api/me/keys/test", { method: "POST", json: { providerId: "alpaca_trading", environment: "production" } });
      if (!t.result?.ok) { setFixMsg(`Alpaca refused the live keys: ${t.result?.message ?? "test failed"}. Make sure they're live (AK…) Trading API keys, not paper (PK…) — regenerate them on alpaca.markets if needed.`); keys.refresh(); return; }
      await api("/api/wallet/accounts", { method: "POST", json: { type: "byo_broker", providerId: "alpaca_trading", environment: "production", label: "Alpaca (live)" } });
      toast("Alpaca live account tested and connected", "up");
      await Promise.all([keys.refresh(), accts.refresh(), rdq.refresh()]);
    } catch (e: any) { setFixMsg(e.message); } finally { setFixing(false); }
  }
  const stockSt: St = alpacaReal && rd?.liveStocks ? "ok" : alpacaReal || liveKeys.length ? "warn" : "no";
  const stockText = alpacaReal
    ? `Connected: ${alpacaReal.label}.${rd && !rd.liveStocks ? " Real stock trading is still switched off (Real money switch)." : " Real stock trades and their profit happen in this Alpaca account and show on alpaca.markets."}`
    : liveKeys.length
      ? `Your Alpaca live keys are saved${liveKeyOk ? " and work" : " but haven't been tested yet"}. The last step is linking your Alpaca live trading account so real stock orders have somewhere to go — one click below.`
      : "Not set up. The Alpaca keys under “Merod platform APIs” only give Merod stock prices; they don't trade for you. Add your own Alpaca live keys below (💵 Real money), then connect the account in Wallet & Funding.";
  const cryptoSt: St = cryptoReal.length && rd?.liveCrypto ? "ok" : cryptoReal.length ? "warn" : "no";
  const cryptoText = cryptoReal.length
    ? `Real crypto trades and their profit stay in: ${cryptoReal.map((a) => a.label).join(", ")}.${rd && !rd.liveCrypto ? " Real crypto trading is still switched off (Real money switch)." : ""}`
    : `No real crypto account connected yet, so there's nowhere for real crypto profit to go. Connect an exchange (Coinbase, Kraken…) or a wallet (Merod Wallet, Phantom) in Wallet & Funding.${watch.length ? ` (${watch.length} watch-only wallet${watch.length === 1 ? "" : "s"} can't trade.)` : ""}`;

  return (
    <section className="rounded-2xl border-2 border-warn/50 bg-panel/80 p-5">
      <div className="flex flex-wrap items-center gap-2"><MoneyBadge kind="real" /><h2 className="text-[1.15rem] font-semibold">Is my real money set up?</h2></div>
      <ul className="mt-3 space-y-2 text-[13px]">
        <Row st={stockSt} title="Real stocks · your Alpaca account" text={stockText} href={alpacaReal || liveKeys.length ? undefined : "#keys"} cta={alpacaReal || liveKeys.length ? undefined : "Add my Alpaca live keys"}
          extra={!alpacaReal && liveKeys.length ? (
            <div className="mt-1 space-y-1">
              <button onClick={testAndConnect} disabled={fixing} className="rounded-lg bg-grad px-3 py-1 text-[12px] font-semibold text-bg disabled:opacity-60">{fixing ? "Testing & connecting…" : liveKeyOk ? "Connect my Alpaca live account" : "Test & connect now"}</button>
              {fixMsg && <p className="text-[12px] text-down">{fixMsg}</p>}
            </div>
          ) : null} />
        <Row st={cryptoSt} title="Real crypto · where crypto profit goes" text={cryptoText} href={cryptoReal.length ? undefined : "/wallet"} cta={cryptoReal.length ? undefined : "Connect an exchange or wallet"} />
        <Row st={rd ? (rd.liveStocks && rd.liveCrypto && rd.automatedRealMoney ? "ok" : rd.liveStocks || rd.liveCrypto ? "warn" : "no") : "wait"} title="Real money switch"
          text={rd ? `Stocks ${rd.liveStocks ? "ON" : "off"} · Crypto ${rd.liveCrypto ? "ON" : "off"} · Bots & AI with real money ${rd.automatedRealMoney ? "ON" : "off"}` : "Checking…"} />
        <Row st={!rd ? "wait" : rd.twoFactor ? "ok" : "no"} title="2FA" text={!rd ? (rdq.error ? "Couldn't check right now — refresh to try again." : "Checking…") : rd.twoFactor ? "On. Real-money actions ask for your code." : "Off. Real money needs 2FA (Settings → Security)."} href={rd && !rd.twoFactor ? "/settings" : undefined} cta={rd && !rd.twoFactor ? "Turn on 2FA" : undefined} />
      </ul>
      <div className="mt-3 rounded-xl border border-[#6aa8ff]/40 bg-[rgba(106,168,255,.06)] p-3 text-[12.5px] text-muted">
        <div className="mb-1 flex items-center gap-2"><MoneyBadge kind="paper" /><span className="font-semibold text-text">Paper set-ups (no real money)</span></div>
        Merod paper account: always on (practice money inside Merod). · Alpaca paper: {alpacaPaper ? `connected (${alpacaPaper.label}), so paper stock trades sent there show on Alpaca's paper dashboard` : paperKeys.length ? "keys saved, account not connected" : "not set up (optional)"}.
      </div>
    </section>
  );
}

function Row({ st, title, text, href, cta, extra }: { st: St; title: string; text: string; href?: string; cta?: string; extra?: React.ReactNode }) {
  const I = st === "ok" ? CheckCircle2 : st === "warn" || st === "wait" ? AlertTriangle : XCircle;
  return (
    <li className={cx("flex gap-2.5 rounded-xl border px-3 py-2", st === "ok" ? "border-up/30 bg-up/5" : st === "warn" ? "border-warn/40 bg-warn-soft/30" : st === "wait" ? "border-line bg-panel/40" : "border-down/30 bg-down-soft/20")}>
      <I className={cx("mt-0.5 size-4 shrink-0", st === "ok" ? "text-up" : st === "warn" ? "text-warn" : st === "wait" ? "text-faint" : "text-down")} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title} {st !== "wait" && <span className={cx("ml-1 text-[11px] font-bold", st === "ok" ? "text-up" : st === "warn" ? "text-warn" : "text-down")}>{st === "ok" ? "READY" : st === "warn" ? "ALMOST" : "NOT SET UP"}</span>}</div>
        <p className="text-[12.5px] text-muted">{text}</p>
        {extra}
        {href && cta && (href.startsWith("#") ? <a href={href} className="mt-0.5 inline-block text-[12px] text-accent-2 hover:underline">{cta} →</a> : <Link href={href} className="mt-0.5 inline-block text-[12px] text-accent-2 hover:underline">{cta} →</Link>)}
      </div>
    </li>
  );
}
