"use client";
import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

const b64ToBytes = (s: string) => { const p = "=".repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
const isIOS = () => typeof navigator !== "undefined" && /iPhone|iPad|iPod/.test(navigator.userAgent);
const standalone = () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true);
const supported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Turn lock-screen notifications on for this device, and choose which kinds. */
export function useLockScreen() {
  const [state, setState] = useState<"loading" | "unsupported" | "need-home" | "denied" | "on" | "off">("loading");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  async function check() {
    if (!supported()) return setState(isIOS() && !standalone() ? "need-home" : "unsupported");
    if (Notification.permission === "denied") return setState("denied");
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    setEndpoint(sub?.endpoint ?? null);
    setState(sub ? "on" : "off");
  }
  useEffect(() => { void check(); }, []);
  async function turnOn(publicKey: string) {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { await check(); throw new Error(perm === "denied" ? "Notifications are blocked for Merod. Turn them on in your phone's Settings → Notifications → Merod." : "Not allowed"); }
    const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
    const j = sub.toJSON() as any;
    await api("/api/push", { method: "POST", json: { subscription: { endpoint: j.endpoint, keys: j.keys }, device: `${isIOS() ? "iPhone" : navigator.platform || "Browser"}${standalone() ? " app" : ""}` } });
    await check();
  }
  async function turnOff() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await api("/api/push", { method: "DELETE", json: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    await check();
  }
  return { state, endpoint, turnOn, turnOff, check };
}

const KINDS: [string, string, string][] = [["profits", "Profits", "a sale that made money (+$ and coin)"], ["approvals", "Approvals", "orders waiting for your OK"], ["alerts", "Alerts & warnings", "price alerts, problems"], ["allsee", "AllSee", "AllSee buys and problems"], ["auton", "Auton", "Auton's decisions and trades"], ["bots", "Bots, agents & schedules", "bot actions, AI agents, schedules"], ["mimic", "Mimic", "copied trades and wallet news"], ["money", "Money moves", "deposits, transfers, e-wallets"], ["security", "Security", "new sign-ins, password changes"], ["summary", "Daily recap", "about 8pm: today's profit and trades"], ["other", "Everything else", "other Merod notifications"]];
const ONLY_PROFITS = { trades: "off", profits: true, alerts: false, approvals: false, bots: false, auton: false, allsee: false, mimic: false, money: false, security: true, summary: false, other: false };
const EVERYTHING = { trades: "real", profits: true, alerts: true, approvals: true, bots: true, auton: true, allsee: true, mimic: true, money: true, security: true, summary: true, other: true };

export function LockScreenCard() {
  const toast = useToast();
  const info = useApi<any>("/api/push");
  const ls = useLockScreen();
  const [busy, setBusy] = useState(false);
  const prefs = info.data?.prefs ?? {};
  const save = async (p: any) => { try { await api("/api/push", { method: "PATCH", json: { prefs: p } }); info.refresh(); } catch (e: any) { toast(e.message, "down"); } };
  const on = async () => { setBusy(true); try { await ls.turnOn(info.data.publicKey); toast("Lock-screen notifications are on for this device", "up"); await api("/api/push", { method: "POST", json: { test: true } }); info.refresh(); } catch (e: any) { toast(e.message, "down"); } finally { setBusy(false); } };
  return (
    <section className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-center gap-2"><BellRing className="size-4 text-accent-2" /><h3 className="text-[14px] font-semibold">Lock-screen notifications</h3>
        <span className={cx("ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold", ls.state === "on" ? "bg-up/15 text-up" : "bg-panel-2 text-muted")}>{ls.state === "on" ? "On for this device" : ls.state === "loading" ? "…" : "Off on this device"}</span></div>
      <p className="mt-1 text-[12.5px] text-muted">Fills, profits and alerts on your phone&apos;s lock screen, even when Merod is closed.{info.data?.devices ? ` ${info.data.devices} device${info.data.devices === 1 ? "" : "s"} get them.` : ""}</p>
      <div className="mt-3">
        {ls.state === "need-home" && <p className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">On iPhone, first add Merod to your Home Screen: Safari → Share → <b>Add to Home Screen</b>. Then open Merod from its icon and come back here.</p>}
        {ls.state === "unsupported" && <p className="text-[12.5px] text-muted">This browser can&apos;t show lock-screen notifications. On iPhone use Merod from the Home Screen (iOS 16.4 or newer).</p>}
        {ls.state === "denied" && <p className="rounded-lg border border-down/40 bg-down/10 px-3 py-2 text-[12.5px] text-down">Notifications are blocked for Merod. Turn them on in your phone&apos;s <b>Settings → Notifications → Merod</b>, then come back.</p>}
        {ls.state === "off" && info.data && <button onClick={on} disabled={busy} className="rounded-lg bg-grad px-3 py-2 text-[13px] font-semibold text-bg disabled:opacity-60">{busy ? "Turning on…" : "Turn on for this device"}</button>}
        {ls.state === "on" && (
          <div className="flex flex-wrap gap-2">
            <button onClick={async () => { try { const r: any = await api("/api/push", { method: "POST", json: { test: true } }); toast(r.sent ? "Test sent: check your lock screen" : "No device got it. Turn it off and on again.", r.sent ? "up" : "down"); } catch (e: any) { toast(e.message, "down"); } }} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] hover:bg-panel-2">Send a test</button>
            <button onClick={async () => { await ls.turnOff(); info.refresh(); toast("Off for this device", "up"); }} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] text-muted hover:text-down">Turn off on this device</button>
          </div>
        )}
      </div>
      {info.data && (
        <div className="mt-4 space-y-2 border-t border-line pt-3 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-2"><span className="text-[11px] font-semibold uppercase tracking-wide text-faint">What to send</span>
            <button onClick={() => save(ONLY_PROFITS)} className="ml-auto rounded-md border border-up/50 px-2 py-0.5 text-[11.5px] font-semibold text-up hover:bg-up/10">Only profits</button>
            <button onClick={() => save(EVERYTHING)} className="rounded-md border border-line px-2 py-0.5 text-[11.5px] text-muted hover:text-text">Everything</button></div>
          <div className="flex flex-wrap items-center gap-2"><span className="w-40 font-medium">Trades (every fill)</span>
            {([["real", "Real money only"], ["all", "All (incl. paper)"], ["off", "Off"]] as const).map(([v, l]) => <button key={v} onClick={() => save({ trades: v })} className={cx("rounded-md px-2 py-0.5", prefs.trades === v ? "bg-accent/20 font-semibold text-accent-2" : "text-muted hover:text-text")}>{l}</button>)}</div>
          {KINDS.map(([k, l, d]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={prefs[k] !== false} onChange={(e) => save({ [k]: e.target.checked })} /><span className="w-40 font-medium">{l}</span><span className="text-faint">{d}</span></label>
          ))}
          <p className="text-[11px] text-faint">Busy bots never flood your phone: at most one notification per kind every 30 seconds (the next one says how many more happened).</p>
        </div>
      )}
    </section>
  );
}

/** One-time prompt inside the Home Screen app: turn on notifications (asks once; hide with ×). */
export function LockScreenPrompt() {
  const toast = useToast();
  const ls = useLockScreen();
  const [hidden, setHidden] = useState(true);
  const info = useApi<any>(!hidden && ls.state === "off" ? "/api/push" : null);
  useEffect(() => { try { setHidden(!standalone() || localStorage.getItem("merod-push-prompt") === "hide"); } catch { setHidden(true); } }, []);
  if (hidden || ls.state !== "off") return null;
  const hide = () => { setHidden(true); try { localStorage.setItem("merod-push-prompt", "hide"); } catch { /* ignore */ } };
  return (
    <div className="flex items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-[12.5px]">
      <BellRing className="size-4 shrink-0 text-accent-2" />
      <span className="min-w-0 flex-1">Get fills, profits and alerts on your lock screen?</span>
      <button disabled={!info.data} onClick={async () => { try { await ls.turnOn(info.data.publicKey); await api("/api/push", { method: "POST", json: { test: true } }); toast("Notifications on", "up"); hide(); } catch (e: any) { toast(e.message, "down"); } }} className="rounded-md bg-grad px-2.5 py-1 font-semibold text-bg disabled:opacity-60">Turn on</button>
      <button onClick={hide} aria-label="Not now" className="rounded p-1 text-faint hover:text-text"><X className="size-3.5" /></button>
    </div>
  );
}
