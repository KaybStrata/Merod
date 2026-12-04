"use client";
import { Rocket } from "lucide-react";
import { cx } from "@/components/ui";
import { openFloat } from "@/components/talk/FloatingPages";

/** Top-bar "Jump in" button: opens Jump in as a floating window (move, resize, minimize, maximize; other windows stay open). */
export function JumpInButton({ className }: { className?: string }) {
  return (
    <button onClick={() => openFloat("jumpin")} title="Jump in: run your paper bots, Auton and Modo with real money — set the investment, $ per trade, coins, % per loop and stop-loss, then go live"
      className={cx("flex h-8 items-center gap-1.5 rounded-lg border border-warn/50 px-2.5 text-[12.5px] font-semibold text-warn hover:bg-warn/10", className)}>
      <Rocket className="size-3.5" /><span className="hidden xl:inline">Jump in</span>
    </button>
  );
}
