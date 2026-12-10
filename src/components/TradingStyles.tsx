"use client";
import Link from "next/link";
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, ArrowLeftRight, MessageCircle, MessagesSquare, Eye, Cpu, Bot, Repeat, Zap, Lightbulb, Gauge, LayoutGrid, X } from "lucide-react";
import { useApi } from "@/lib/api";
import { cx } from "@/components/ui";

type S = { href: string; label: string; hint: string; icon: any; status?: (d: any) => { text: string; on: boolean } | null; owner?: boolean };
/** Every way to trade on Merod, with its live status. */
const STYLES: S[] = [
  { href: "/talk", label: "Talk", hint: "chat to trade", icon: MessageCircle },
  { href: "/allsee", label: "AllSee", hint: "scans everything", icon: Eye, status: (d) => ({ on: d.allsee.on, text: d.allsee.on ? `on · ${d.allsee.open} held` : d.allsee.open ? `off · ${d.allsee.open} held` : "off" }) },
  { href: "/auton", label: "Auton", hint: "fully autonomous AI", icon: Cpu, status: (d) => ({ on: d.auton.on, text: d.auton.on ? "on" : "off" }) },
  { href: "/bots", label: "Bots", hint: "strategies on autopilot", icon: Bot, status: (d) => ({ on: d.bots.running > 0, text: `${d.bots.running} running` }) },
  { href: "/auto", label: "Auto trading", hint: "hands-off trades", icon: Gauge, status: (d) => ({ on: d.auto.on, text: d.auto.on ? "on" : "off" }), owner: true },
  { href: "/mimic", label: "Mimic", hint: "copy top wallets", icon: Repeat, status: (d) => ({ on: d.mimic.active > 0, text: `${d.mimic.active} copying` }), owner: true },
  { href: "/trade", label: "Manual", hint: "buy & sell yourself", icon: ArrowLeftRight },
  { href: "/ai", label: "Ask Merod", hint: "one-off prompts", icon: MessagesSquare },
  { href: "/shortcuts", label: "Shortcuts", hint: "one-tap trades", icon: Zap },
  { href: "/advisor", label: "Tomo", hint: "tips & autopilot", icon: Lightbulb, status: (d) => ({ on: d.tomo.on, text: d.tomo.on ? "on" : "off" }) },
];

export function StylesGrid({ compact, row, onPick }: { compact?: boolean; row?: boolean; onPick?: () => void }) {
  const { data } = useApi<any>("/api/styles", { refreshMs: 20_000 });
  const path = usePathname() ?? "";
  const router = useRouter();
  const [going, setGoing] = useState<string | null>(null);
  // Tap → spinner right away; if the page hasn't switched within 1.5s (slow connection / busy server), load it directly.
  const go = (e: React.MouseEvent, href: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    setGoing(href); onPick?.();
    router.push(href);
    const from = window.location.pathname;
    setTimeout(() => { if (window.location.pathname === from) window.location.assign(href); }, 1500);
  };
  const list = STYLES.filter((s) => !s.owner || data?.owner !== false);
  return (
    <div className={cx(row ? "-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0 lg:grid-cols-10" : "grid gap-2", !row && (compact ? "grid-cols-3" : "grid-cols-3 sm:grid-cols-5"))}>
      {list.map((s) => {
        const st = data && s.status ? s.status(data) : null;
        const here = path === s.href || path.startsWith(s.href + "/");
        return (
          <Link key={s.href} href={s.href} prefetch onClick={(e) => go(e, s.href)}
            className={cx("flex min-w-0 touch-manipulation select-none flex-col items-center gap-1 rounded-xl border px-1.5 py-2.5 text-center hover:border-accent/50 hover:bg-accent/5 active:scale-[0.97] active:bg-accent/10", row && "w-[5.5rem] shrink-0 snap-start sm:w-auto", here ? "border-accent/60 bg-accent/10" : "border-line bg-panel")}>
            <span className="relative">{going === s.href ? <Loader2 className="size-5 animate-spin text-accent-2" /> : <s.icon className={cx("size-5", here ? "text-accent-2" : "text-text")} strokeWidth={1.7} />}
              {st && <span className={cx("absolute -right-1.5 -top-1 size-2 rounded-full", st.on ? "bg-up" : "bg-line-2")} />}</span>
            <span className="w-full truncate text-[12px] font-semibold">{s.label}</span>
            <span className="w-full truncate text-[10px] text-faint">{st ? st.text : s.hint}</span>
          </Link>
        );
      })}
    </div>
  );
}

/** "Styles" button that opens every trading style in a sheet (used in Talk's top bar and the phone bottom bar). */
export function StylesButton({ className, label = true }: { className?: string; label?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="Trading styles: Talk, AllSee, Auton, Bots, Auto, Mimic, Manual…" aria-label="Trading styles"
        className={cx("flex h-8 items-center gap-1.5 rounded-lg border border-accent/50 px-2.5 text-[12.5px] font-semibold text-accent-2 hover:bg-accent/10", className)}>
        <LayoutGrid className="size-3.5" />{label && <span className="hidden sm:inline">Styles</span>}
      </button>
      {open && <StylesSheet onClose={() => setOpen(false)} />}
    </>
  );
}

export function StylesSheet({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-lg rounded-t-2xl border border-line bg-bg-2 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2"><LayoutGrid className="size-4 text-accent-2" /><span className="text-[15px] font-semibold">Trading styles</span>
          <button onClick={onClose} className="ml-auto rounded p-1 text-faint hover:text-text" aria-label="Close"><X className="size-4" /></button></div>
        <StylesGrid compact onPick={onClose} />
      </div>
    </div>
  );
}

/** Trading styles row for Home. */
export function StylesStrip() {
  return (
    <section>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-faint"><LayoutGrid className="size-3" />Trading styles</div>
      <StylesGrid row />
    </section>
  );
}
