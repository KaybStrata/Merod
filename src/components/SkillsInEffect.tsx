"use client";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { useApi } from "@/lib/api";

/** On a bot's or AI's page: which of your skills, points and rules apply to it, and what Merod enforces from each. */
export function SkillsInEffect({ source, id }: { source: "bot" | "agent"; id: string }) {
  const { data } = useApi<any>(`/api/skills/applies?source=${source}&ref=${id}`, { refreshMs: 60_000 });
  if (!data) return null;
  const skills: any[] = data.skills ?? [];
  return (
    <div className="rounded-xl border border-line bg-bg-2/50 p-3 text-[12px]">
      <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold"><Sparkles className="size-3.5 text-accent-2" /> Skills in effect for this {source === "bot" ? "bot" : "AI"}</div>
      {data.sellOnlyInProfit && <div className="mb-1 text-up">• Settings switch: only sells in profit ({data.minProfitPct > 0 ? `at least +${data.minProfitPct}%` : "any profit"}, after fees). Losing sales are held until they turn profitable.</div>}
      {skills.length ? skills.map((s) => (
        <div key={s.id} className="border-t border-line/60 py-1.5 first:border-t-0">
          <div className="font-medium">{s.name} <span className="text-[10.5px] font-normal text-faint">{s.kind}</span></div>
          <div className="text-[11px] text-muted">{s.instructions}</div>
          {s.enforced.length > 0
            ? <div className="mt-0.5 text-[11px] text-accent-2">Merod enforces: {s.enforced.join(" · ")}</div>
            : <div className="mt-0.5 text-[11px] text-faint">Guides the AI&apos;s decisions (nothing here Merod can lock in as a hard rule).</div>}
        </div>
      )) : <div className="text-faint">No skills on. Add one from the prompt box (Send as → Skill).</div>}
      <Link href="/talk" className="mt-1 inline-block text-[11px] text-accent-2 hover:underline">Manage skills →</Link>
    </div>
  );
}
