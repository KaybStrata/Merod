import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, route } from "@/server/http";
import { allSeeView, setAllSee, runAllSee, buyNow, setTargetPrice, setTargetPct, setTradeOptions, masterSwitch, rescanOnly, withAllSee, setLoopSizes } from "@/server/allsee";

/** Which AllSee tab: ?i=2 (1 when missing). */
const instOf = (req: Request) => Number(new URL(req.url).searchParams.get("i") ?? 1) || 1;

/** GET → AllSee's settings, what it sees, its trades, P&L and what it learned. PATCH → settings / switches. POST → scan now, or { assetId } = Buy this one now. */
export const GET = route(async (req) => withAllSee(instOf(req), async () => ok(await allSeeView((await requireUser()).id))));
const patchImpl = async (req: Request) => {
  const u = await requireUser();
  const b = await parse(req, z.object({ active: z.boolean().optional(), budgetUsd: z.number().min(10).max(1e9).optional(), tradeUsd: z.number().min(1).max(1e8).optional(),
    maxOpen: z.number().int().min(1).max(100).optional(), takeProfitPct: z.number().min(0.01).max(1000).optional(), stopLossPct: z.number().min(0).max(100).optional(), minScore: z.number().min(0.2).max(10).optional(),
    top20Active: z.boolean().optional(), top20EveryHours: z.number().min(15 / 3600).max(168).optional(), top20Usd: z.number().min(1).max(1e7).optional(), top20TpPct: z.number().min(0.001).max(100).optional(),
    autoBuy: z.boolean().optional(), realMoney: z.boolean().optional(), loop: z.boolean().optional(), markets: z.enum(["both", "crypto", "stocks"]).optional(), everySec: z.number().int().min(15).max(86400).optional(), takeProfitUsd: z.number().min(0).max(1e9).optional(),
    topCoins: z.number().int().min(0).max(50).optional(), topStocks: z.number().int().min(0).max(50).optional(),
    loopSizes: z.record(z.string().uuid(), z.number().min(1).max(1e7)).optional() }));
  const { loopSizes, ...rest } = b;
  await setAllSee(u.id, rest);
  if (loopSizes) await setLoopSizes(u.id, loopSizes);
  return ok(await allSeeView(u.id));
};
const postImpl = async (req: Request) => {
  const u = await requireUser();
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  if (body?.tradeId && body.targetPct !== undefined && body.targetUsd === undefined && body.loop === undefined && body.loopMinutes === undefined) { const line = await setTargetPct(u.id, Number(body.tradeId), body.targetPct === null || body.targetPct === "" ? null : Number(body.targetPct)); return ok({ line, view: await allSeeView(u.id) }); }
  if (body?.sellEverything === true) { const { sellEverything } = await import("@/server/allsee-command"); const reply = await sellEverything(u.id); return ok({ reply, view: await allSeeView(u.id) }); }
  if (Array.isArray(body?.sellTradeIds)) { const { sellPicked } = await import("@/server/allsee-command"); const reply = await sellPicked(u.id, body.sellTradeIds); return ok({ reply, view: await allSeeView(u.id) }); }
  if (body?.revamp === true) { const { revampAllSee } = await import("@/server/allsee"); const line = await revampAllSee(u.id); return ok({ line, view: await allSeeView(u.id) }); }
  if (body?.rescan) { const n = await rescanOnly(u.id); return ok({ line: `Rescanned: ${n} coins & stocks seen (nothing bought)`, view: await allSeeView(u.id) }); }
  if (body?.master === "automate" || body?.master === "loop") { const line = await masterSwitch(u.id, body.master, !!body.on); return ok({ line, view: await allSeeView(u.id) }); }
  if (body?.command) { const { allSeeCommand } = await import("@/server/allsee-command"); const reply = await allSeeCommand(u.id, String(body.command).slice(0, 500)); return ok({ reply, view: await allSeeView(u.id) }); }
  if (body?.tradeId && body.targetPrice !== undefined) { const line = await setTargetPrice(u.id, Number(body.tradeId), body.targetPrice == null || body.targetPrice === "" ? null : Number(body.targetPrice)); return ok({ line, view: await allSeeView(u.id) }); }
  if (body?.tradeId && (body.targetUsd !== undefined || body.loop !== undefined || body.loopMinutes !== undefined)) { const line = await setTradeOptions(u.id, Number(body.tradeId), { targetUsd: body.targetUsd === undefined ? undefined : body.targetUsd === null || body.targetUsd === "" ? null : Number(body.targetUsd), loop: body.loop === undefined ? undefined : !!body.loop, loopMinutes: body.loopMinutes === undefined ? undefined : body.loopMinutes === null ? null : Number(body.loopMinutes) }); return ok({ line, view: await allSeeView(u.id) }); }
  if (body?.assetId) { const line = await buyNow(u.id, String(body.assetId), { usd: body.usd != null ? Number(body.usd) : null, targetPct: body.targetPct != null ? Number(body.targetPct) : null, targetUsd: body.targetUsd != null ? Number(body.targetUsd) : null, loop: !!body.loop, loopMinutes: body.loopMinutes != null ? Number(body.loopMinutes) : null }); return ok({ line, view: await allSeeView(u.id) }); }
  return ok({ run: await runAllSee(u.id, { manual: !!body?.manual }), view: await allSeeView(u.id) });
};
export const PATCH = route((req) => withAllSee(instOf(req), () => patchImpl(req)));
export const POST = route((req) => withAllSee(instOf(req), () => postImpl(req)));
export const maxDuration = 60;
