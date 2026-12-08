import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { priceChanges } from "@/server/allsee";

/** GET ?secs=<window>&ids=<asset ids, comma separated> → { [assetId]: % change over that window | null }. */
export const GET = route(async (req) => {
  await requireUser();
  const sp = new URL(req.url).searchParams;
  const ids = (sp.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);
  return ok({ changes: await priceChanges(ids, Number(sp.get("secs") ?? 86400)) });
});
