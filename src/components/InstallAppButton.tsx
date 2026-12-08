"use client";
import { useEffect, useState } from "react";
import { Download, Share, PlusSquare, X } from "lucide-react";
import { cx } from "@/components/ui";

/**
 * "Get the app": installs Merod like an app without an app store. Android / desktop Chrome & Edge: one tap (the
 * browser's own install). iPhone / iPad: shows the 3 Safari steps (Share → Add to Home Screen → Add). Hidden once
 * Merod is already running as the installed app.
 */
export function InstallAppButton({ variant = "solid", className, label = "Get the app" }: { variant?: "solid" | "outline" | "icon"; className?: string; label?: string }) {
  const [prompt, setPrompt] = useState<any>(null);
  const [installed, setInstalled] = useState(false);
  const [help, setHelp] = useState(false);
  const [ios, setIos] = useState(false), [safari, setSafari] = useState(true);
  useEffect(() => {
    const ua = navigator.userAgent;
    setIos(/iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    setSafari(/Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA/.test(ua));
    setInstalled(window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true);
    const onPrompt = (e: any) => { e.preventDefault(); setPrompt(e); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);
  if (installed) return null;
  async function go() {
    if (prompt) { prompt.prompt(); const r = await prompt.userChoice.catch(() => null); if (r?.outcome === "accepted") setInstalled(true); setPrompt(null); return; }
    setHelp(true);
  }
  const cls = variant === "icon"
    ? "flex size-9 items-center justify-center rounded-lg border border-line text-muted hover:border-accent/50 hover:text-accent-2"
    : variant === "outline"
    ? "flex h-11 items-center gap-2 rounded-xl border border-accent/50 px-5 text-[14px] font-semibold text-accent-2 hover:bg-accent/10"
    : "flex h-9 items-center gap-1.5 rounded-lg border border-accent/50 bg-accent/10 px-3 text-[13px] font-semibold text-accent-2 hover:bg-accent/20";
  return (
    <>
      <button type="button" onClick={go} className={cx(cls, className)} title="Install Merod as an app on your phone or computer (no app store)" aria-label={label}>
        <Download className="size-4" />{variant !== "icon" && <span>{label}</span>}
      </button>
      {help && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 p-4 sm:items-center" onClick={() => setHelp(false)}>
          <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <img src="/icons/icon-192.png" alt="" className="size-12 rounded-xl" />
              <div><div className="text-[16px] font-semibold">Get Merod on your {ios ? "iPhone" : "device"}</div><div className="text-[12px] text-muted">Free · no app store · updates itself</div></div>
              <button onClick={() => setHelp(false)} className="ml-auto rounded p-1 text-faint hover:text-text" aria-label="Close"><X className="size-4" /></button>
            </div>
            {ios ? (
              <>
                {!safari && <p className="mt-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-[12.5px] text-warn">Open this page in <b>Safari</b> first (iPhone only lets Safari add apps to the Home Screen).</p>}
                <ol className="mt-4 space-y-3 text-[14px]">
                  <li className="flex items-center gap-3"><span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[13px] font-bold text-accent-2">1</span><span>Tap <Share className="inline size-4 align-[-2px] text-accent-2" /> <b>Share</b> at the bottom of Safari</span></li>
                  <li className="flex items-center gap-3"><span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[13px] font-bold text-accent-2">2</span><span>Scroll and tap <PlusSquare className="inline size-4 align-[-2px] text-accent-2" /> <b>Add to Home Screen</b></span></li>
                  <li className="flex items-center gap-3"><span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[13px] font-bold text-accent-2">3</span><span>Tap <b>Add</b>, then open Merod from your Home Screen</span></li>
                </ol>
                <p className="mt-4 text-[11.5px] text-faint">Then turn on lock-screen notifications from Home (needs iOS 16.4+).</p>
              </>
            ) : (
              <ol className="mt-4 space-y-2 text-[13.5px] text-muted">
                <li><b className="text-text">Chrome / Edge (Android, Windows, Mac):</b> tap the browser menu (⋮) → <b className="text-text">Install app</b> or <b className="text-text">Add to Home screen</b>.</li>
                <li><b className="text-text">Mac Safari:</b> File → <b className="text-text">Add to Dock</b>.</li>
                <li><b className="text-text">iPhone / iPad:</b> open this page in Safari → Share → <b className="text-text">Add to Home Screen</b>.</li>
              </ol>
            )}
            <button onClick={() => setHelp(false)} className="mt-5 w-full rounded-xl bg-grad py-2.5 text-[14px] font-semibold text-bg">Got it</button>
          </div>
        </div>
      )}
    </>
  );
}
