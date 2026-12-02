import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { profitMap } from "@/server/pnl-map";

/** Profit map: net, winners, losers, fees per source × time frame, plus positions still held. */
export const GET = route(async () => ok(await profitMap((await requireUser()).id)));
