import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";
import { extractRules, describeRules } from "@/server/skills";

/** GET ?source=bot|agent&ref=<id> → the active skills, points and rules that apply to that bot / AI, and what Merod enforces from each. */
export const GET = route(async (req) => {
  const u = await requireUser();
  const sp = new URL(req.url).searchParams;
  const source = sp.get("source") === "agent" ? "agent" : "bot";
  const ref = sp.get("ref");
  const rows = await q<any>(
    `SELECT id, kind, name, instructions, scope FROM skills WHERE user_id=$1 AND active AND (expires_at IS NULL OR expires_at > now())
       AND (kind <> 'rule' OR scope = 'all' OR scope = 'bots' OR (scope = 'bot' AND scope_ref = $2)) ORDER BY kind, created_at`, [u.id, ref]);
  const risk = (await q<any>("SELECT sell_only_in_profit, min_profit_pct FROM risk_settings WHERE user_id=$1", [u.id]))[0];
  return ok({
    source,
    skills: rows.map((r) => ({ id: r.id, kind: r.kind, name: r.name, instructions: r.instructions, enforced: describeRules(extractRules(String(r.instructions))) })),
    sellOnlyInProfit: !!risk?.sell_only_in_profit, minProfitPct: Number(risk?.min_profit_pct ?? 0.5),
  });
});
