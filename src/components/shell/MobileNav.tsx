"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Home, MessageCircle, LayoutGrid, Eye, Menu } from "lucide-react";
import { StylesSheet } from "@/components/TradingStyles";
import { cx } from "@/components/ui";

// "Menu" opens the full side menu (every Merod page: Markets, Trade, Bots, Mimic, Auton, Activity, Settings…).
const TABS: { href: string; label: string; icon: any; center?: boolean; also?: string[]; menu?: boolean; styles?: boolean }[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/talk", label: "Talk", icon: MessageCircle },
  { href: "#styles", label: "Styles", icon: LayoutGrid, center: true, styles: true },
  { href: "/allsee", label: "AllSee", icon: Eye },
  { href: "#menu", label: "Menu", icon: Menu, menu: true },
];

/** Bottom tab bar for phones and tablets (hidden on desktop, where the sidebar is shown). */
export function MobileNav() {
  const pathname = usePathname();
  // iPhone: while the keyboard is open the bar hides (otherwise iOS leaves it stuck mid-screen, where the keyboard's top
  // was); when the keyboard closes, the page is nudged so fixed bars snap back to the bottom.
  const [kb, setKb] = useState(false);
  const [styles, setStyles] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const typing = () => { const el = document.activeElement as HTMLElement | null; return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable) && !["checkbox", "radio", "range", "button", "submit"].includes((el as HTMLInputElement).type); };
    const check = () => setKb(typing() || (!!vv && vv.height < window.innerHeight - 120));
    const out = () => setTimeout(() => { check(); if (!typing()) window.scrollTo(window.scrollX, window.scrollY + 1), window.scrollTo(window.scrollX, window.scrollY - 1); }, 60);
    document.addEventListener("focusin", check); document.addEventListener("focusout", out);
    vv?.addEventListener("resize", check);
    return () => { document.removeEventListener("focusin", check); document.removeEventListener("focusout", out); vv?.removeEventListener("resize", check); };
  }, []);
  const on = (t: (typeof TABS)[number]) => !t.menu && !t.styles && (t.href === "/" ? pathname === "/" : pathname === t.href || pathname.startsWith(t.href + "/") || !!t.also?.some((a) => pathname.startsWith(a)));
  return (
    <>
    <nav aria-label="Main" aria-hidden={kb} style={{ transform: "translateZ(0)" }}
      className={cx("fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg-2/95 pb-[env(safe-area-inset-bottom)] backdrop-blur transition-opacity lg:hidden", kb && "pointer-events-none invisible opacity-0")}>
      <ul className="mx-auto grid h-16 max-w-md grid-cols-5 items-center px-2">
        {TABS.map((t) => {
          const active = on(t);
          return (
            <li key={t.href} className="flex justify-center">
              <Link href={t.href} aria-current={active ? "page" : undefined} onClick={t.menu ? (e) => { e.preventDefault(); window.dispatchEvent(new Event("merod-open-menu")); } : t.styles ? (e) => { e.preventDefault(); setStyles(true); } : undefined}
                className={cx("flex flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[10px] font-medium", active ? "text-accent-2" : "text-muted")}>
                {t.center
                  ? <span className={cx("-mt-5 flex size-11 items-center justify-center rounded-full bg-grad shadow-lg", active && "ring-2 ring-accent/50")}><t.icon className="size-5" /></span>
                  : <t.icon className="size-5" strokeWidth={1.7} />}
                <span>{t.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
    {styles && <StylesSheet onClose={() => setStyles(false)} />}
    </>
  );
}
