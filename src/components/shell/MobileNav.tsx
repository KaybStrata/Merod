"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, MessageCircle, MessagesSquare, Eye, Menu } from "lucide-react";
import { cx } from "@/components/ui";

// "Menu" opens the full side menu (every Merod page: Markets, Trade, Bots, Mimic, Auton, Activity, Settings…).
const TABS: { href: string; label: string; icon: any; center?: boolean; also?: string[]; menu?: boolean }[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/talk", label: "Talk", icon: MessageCircle },
  { href: "/ai", label: "Ask Merod", icon: MessagesSquare, center: true },
  { href: "/allsee", label: "AllSee", icon: Eye },
  { href: "#menu", label: "Menu", icon: Menu, menu: true },
];

/** Bottom tab bar for phones and tablets (hidden on desktop, where the sidebar is shown). */
export function MobileNav() {
  const pathname = usePathname();
  const on = (t: (typeof TABS)[number]) => !t.menu && (t.href === "/" ? pathname === "/" : pathname === t.href || pathname.startsWith(t.href + "/") || !!t.also?.some((a) => pathname.startsWith(a)));
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg-2/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="mx-auto grid h-16 max-w-md grid-cols-5 items-center px-2">
        {TABS.map((t) => {
          const active = on(t);
          return (
            <li key={t.href} className="flex justify-center">
              <Link href={t.href} aria-current={active ? "page" : undefined} onClick={t.menu ? (e) => { e.preventDefault(); window.dispatchEvent(new Event("merod-open-menu")); } : undefined}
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
  );
}
