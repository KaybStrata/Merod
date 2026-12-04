"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Rocket, X } from "lucide-react";
import { cx } from "@/components/ui";
import { JumpInPanel } from "@/components/JumpInPanel";
import { LiveFunds } from "@/components/LiveFunds";
import { JumpInChat } from "@/components/JumpInChat";

/** Top-bar "Jump in" button: opens a large panel to move paper strategies to real money (2FA to go live). */
export function JumpInButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <>
      <button onClick={() => setOpen(true)} title="Jump in: run your paper bots, Auton and Modo with real money — set the investment, $ per trade, coins, % per loop and stop-loss, then confirm with 2FA"
        className={cx("flex h-8 items-center gap-1.5 rounded-lg border border-warn/50 px-2.5 text-[12.5px] font-semibold text-warn hover:bg-warn/10", className)}>
        <Rocket className="size-3.5" /><span className="hidden xl:inline">Jump in</span>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/85 p-3 backdrop-blur-sm sm:p-8" onClick={() => setOpen(false)}>
          <div className="fade-up w-full max-w-5xl space-y-3 pb-64 pt-12 2xl:pt-0" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between">
              <div className="rounded-md bg-bg-2 px-2 py-1 text-[15px] font-semibold text-text">🚀 Jump in</div>
              <button onClick={() => setOpen(false)} className="rounded-md bg-bg-2 p-1.5 text-muted hover:text-text" aria-label="Close"><X className="size-4" /></button>
            </div>
            <LiveFunds floating />
            <JumpInPanel className="bg-bg-2" />
            <JumpInChat floating />
            <p className="mt-2 rounded-md bg-bg-2 px-2 py-1.5 text-center text-[11px] text-muted">You can also type “jump in” or “replace paper money with real money using the same strategies” in the chat. Everything Jump in does shows in Activity → Jump in.</p>
          </div>
        </div>, document.body)}
    </>
  );
}
