"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { cx, useToast } from "@/components/ui";

type Brain = "modo" | "openai" | "anthropic" | "all";
const OPTS: [Brain, string, string][] = [
  ["modo", "Tomo", "Auton decides with its own rules (no key needed)"],
  ["openai", "ChatGPT", "ChatGPT reviews Auton's candidates each cycle and picks what to open (your OpenAI key)"],
  ["anthropic", "Claude", "Claude reviews Auton's candidates each cycle and picks what to open (your Claude key)"],
  ["all", "All", "Tomo, ChatGPT and Claude each vote on every setup; the most-voted open first"],
];
let cache: Brain | null = null;
const subs = new Set<(b: Brain) => void>();

/** Who Auton works with: Tomo, ChatGPT, Claude or all three. Shared state so every picker agrees. */
export function AutonBrainPicker({ className, label = "with" }: { className?: string; label?: string }) {
  const toast = useToast();
  const [brain, setBrain] = useState<Brain | null>(cache);
  useEffect(() => {
    subs.add(setBrain);
    if (cache == null) api<any>("/api/auton").then((r) => { cache = (r.settings?.brain ?? "modo") as Brain; subs.forEach((f) => f(cache!)); }).catch(() => {});
    return () => { subs.delete(setBrain); };
  }, []);
  async function pick(b: Brain) {
    try { await api("/api/auton", { method: "POST", json: { brain: b } }); cache = b; subs.forEach((f) => f(b)); toast(`Auton works with ${OPTS.find((o) => o[0] === b)![1]}`, "up"); }
    catch (e: any) { toast(e.message, "down"); }
  }
  return (
    <span className={cx("inline-flex items-center gap-1 text-[11px]", className)}>
      <span className="text-faint">{label}</span>
      <span className="inline-flex rounded-md border border-line p-0.5">
        {OPTS.map(([k, l, tip]) => (
          <button key={k} type="button" title={tip} onClick={() => pick(k)} className={cx("rounded px-1.5 py-0.5", brain === k ? "bg-orange-400/20 text-orange-200" : "text-muted hover:text-text")}>{l}</button>
        ))}
      </span>
    </span>
  );
}
