import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";

/** Fast "is my real money set up?" check: 2FA, the Real money switches and your real accounts (no trade history scan). */
export const GET = route(async () => {
  const u = await requireUser();
  const { readiness } = await import("@/server/jump-in");
  const rd = await readiness(u.id);
  return ok({ ...rd, marketBlock: undefined, markets: Object.fromEntries((["crypto", "stock", "mixed"] as const).map((m) => [m, rd.marketBlock(m)])) });
});
