"use client";
import { useState } from "react";
import Link from "next/link";
import { api, useApi } from "@/lib/api";
import { Button, Modal, cx, useToast } from "@/components/ui";
import { CodeInput } from "@/components/settings/AccountSecurity";

/**
 * Top-bar PAPER ⇄ REAL MONEY switch for your whole personal account. Real money needs a Google Authenticator code and a
 * connected real account; for the owner the same code also turns on the platform real-money switches. Paper is instant.
 */
export function TradingModeSwitch({ mode, className }: { mode: "paper" | "live"; className?: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const live = mode === "live";
  const rd = useApi<any>(open ? "/api/real-money/status" : null).data;
  async function set(to: "paper" | "live", c?: string) {
    setBusy(true);
    try {
      const r: any = await api("/api/me/trading-mode", { method: "POST", json: { mode: to, ...(c ? { code: c } : {}) } });
      toast(to === "live" ? `REAL MONEY is on for your account${r.changed?.length ? " (platform switches turned on too)" : ""}` : "Back to paper trading", to === "live" ? "down" : "up");
      setOpen(false); setCode("");
      setTimeout(() => window.location.reload(), 600); // everything (prompts, Modo, defaults) picks up the new mode
    } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); }
  }
  return (
    <>
      <button onClick={() => (live ? set("paper") : setOpen(true))} disabled={busy} role="switch" aria-checked={live}
        title={live ? "Your account trades with REAL money. Click to go back to paper (instant)." : "Your account trades with paper money. Click to switch to real money (needs 2FA)."}
        className={cx("flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-2 text-[10px] font-bold tracking-wider disabled:opacity-60", live ? "border-down/50 bg-down-soft text-down" : "border-warn/40 bg-warn-soft text-warn", className)}>
        <span className={live ? "hidden opacity-50 2xl:inline" : ""}>PAPER</span>
        <span className={cx("relative h-4 w-7 rounded-full transition-colors", live ? "bg-down" : "bg-panel-2 ring-1 ring-warn/40")}>
          <span className={cx("absolute top-0.5 size-3 rounded-full bg-white transition-all", live ? "left-[14px]" : "left-0.5")} />
        </span>
        <span className={live ? "" : "hidden opacity-50 2xl:inline"}>REAL MONEY</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Switch your account to real money?">
        <form onSubmit={(e) => { e.preventDefault(); set("live", code); }} className="space-y-3 text-sm">
          <p className="rounded-lg bg-down-soft px-3 py-2 text-xs text-down">Real money. Your prompts, Modo and new trades will use your connected real accounts and move actual funds. Bots keep their own setting — use Jump in to move paper bots to real money. Switch back to paper any time with one click.</p>
          {rd && (
            <ul className="space-y-1 text-xs">
              <li>{rd.twoFactor ? "✅" : "❌"} 2FA (Google Authenticator){!rd.twoFactor && <> · <Link href="/settings" className="underline">turn on</Link></>}</li>
              <li>{rd.accounts?.length ? "✅" : "❌"} Real account connected{rd.accounts?.length ? `: ${rd.accounts.map((a: any) => a.label).join(", ")}` : <> · <Link href="/wallet" className="underline">connect in Wallet & Funding</Link></>}</li>
              <li>{rd.liveStocks && rd.liveCrypto && rd.automatedRealMoney ? "✅" : "⚙️"} Platform real-money switches {rd.liveStocks && rd.liveCrypto && rd.automatedRealMoney ? "on" : (rd.noCode ? "will be turned on too (owner)" : "will be turned on with this code (owner)")}</li>
            </ul>
          )}
          {rd?.noCode ? <p className="text-xs text-faint">No 2FA code needed on your account (Settings → Security).</p> : <div><span className="mb-1 block text-xs font-medium text-muted">Code from Google Authenticator</span><CodeInput value={code} onChange={setCode} autoFocus /></div>}
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" variant="danger" loading={busy} disabled={!rd || (!rd.noCode && code.length !== 6)}>Switch to real money</Button></div>
        </form>
      </Modal>
    </>
  );
}
