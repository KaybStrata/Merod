import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/shell/Logo";
import { FEATURE_GROUPS, HOW_IT_WORKS, SUMMARY, TAGLINE } from "@/lib/merod-features";

export const metadata: Metadata = {
  title: "Features — everything Merod does",
  description: SUMMARY,
  openGraph: { title: "Merod — every feature", description: TAGLINE, type: "website" },
};

/** Public, server-rendered list of every Merod feature (readable without signing in, by people and AI tools). */
export default function Features() {
  return (
    <div className="app-glow min-h-screen overflow-x-hidden">
      <header className="mx-auto flex max-w-[1100px] items-center gap-6 px-4 py-4 sm:px-6">
        <Link href="/" aria-label="Merod home"><Logo /></Link>
        <nav className="hidden items-center gap-4 text-[13px] text-muted md:flex">
          {FEATURE_GROUPS.map((g) => <a key={g.id} href={`#${g.id}`} className="hover:text-text">{g.title}</a>)}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/login" className="rounded-lg px-3 py-2 text-[13px] text-muted hover:text-text">Sign in</Link>
          <Link href="/signup" className="flex h-9 items-center rounded-lg bg-grad px-3.5 text-[13px] font-semibold">Start paper trading</Link>
        </div>
      </header>
      <main className="mx-auto max-w-[1100px] px-4 pb-20 sm:px-6">
        <section className="pt-8">
          <h1 className="text-[36px] font-semibold leading-tight tracking-tight sm:text-[48px]">Everything <span className="serif-accent text-accent-2">Merod</span> does</h1>
          <p className="mt-3 max-w-3xl text-[16px] leading-relaxed text-muted">{SUMMARY}</p>
        </section>
        <section className="mt-10">
          <h2 className="text-[22px] font-semibold">How it works</h2>
          <ol className="mt-4 grid gap-3 md:grid-cols-4">
            {HOW_IT_WORKS.map(([t, d], i) => (
              <li key={t} className="surface rounded-xl p-4"><div className="text-[12px] font-semibold text-accent-2">Step {i + 1}</div><div className="mt-1 font-semibold">{t}</div><p className="mt-1 text-[13px] leading-relaxed text-muted">{d}</p></li>
            ))}
          </ol>
        </section>
        {FEATURE_GROUPS.map((g) => (
          <section key={g.id} id={g.id} className="mt-12 scroll-mt-20">
            <h2 className="text-[24px] font-semibold tracking-tight">{g.title}</h2>
            <p className="mt-1 text-[14px] text-muted">{g.intro}</p>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {g.items.map((it) => (
                <article key={it.name} className="surface rounded-xl p-4">
                  <h3 className="font-semibold">{it.name}</h3>
                  <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{it.text}</p>
                  {it.example && <p className="mt-2 text-[12.5px] text-accent-2">{it.example}</p>}
                </article>
              ))}
            </div>
          </section>
        ))}
        <section className="mt-14 rounded-2xl border border-accent/30 bg-accent-soft/40 p-6 text-center">
          <h2 className="text-[22px] font-semibold">Start with practice money</h2>
          <p className="mx-auto mt-2 max-w-xl text-[14px] text-muted">Paper trading is the default. Real-money trading needs your own connected account, the Real money switch and 2FA. Merod is a tool, not financial advice.</p>
          <Link href="/signup" className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl bg-grad px-5 text-[14px] font-semibold">Start paper trading <ArrowRight className="size-4" /></Link>
        </section>
      </main>
    </div>
  );
}
