import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { profitFrames } from "@/server/pnl-map";

/** Sold-trade profit per time frame (net, winners, losers), plus an optional ?seconds= window. */
export const GET = route(async (req) => ok(await profitFrames((await requireUser()).id, Number(new URL(req.url).searchParams.get("seconds")))));
