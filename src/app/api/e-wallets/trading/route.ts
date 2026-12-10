import { z } from "zod";
import { requireUser } from "@/server/auth";
import { ok, parse, rateLimit, route } from "@/server/http";
import { choices, setChoice, walletOptions } from "@/server/funding";
import { createWallet } from "@/server/ewallets";

const Scope = z.string().regex(/^(talk|allsee:\d{1,4})$/);

/** Trading wallets. GET ?scope=talk|allsee:N → which e-wallet pays for crypto / stock buys there. POST → you pick one (or make a new one). */
export const GET = route(async (req) => {
  const u = await requireUser();
  const scope = Scope.parse(new URL(req.url).searchParams.get("scope") ?? "talk");
  return ok({ scope, choices: await choices(u.id, scope), wallets: await walletOptions(u.id) });
});

export const POST = route(async (req) => {
  const u = await requireUser();
  await rateLimit(`ew-trading:${u.id}`, 120, 3600);
  const b = await parse(req, z.object({ scope: Scope, market: z.enum(["crypto", "stock"]), walletId: z.string().uuid().nullable().optional(), newWalletName: z.string().min(1).max(40).optional() }));
  let walletId = b.walletId ?? null;
  if (b.newWalletName) walletId = (await createWallet(u.id, b.newWalletName)).id;
  const choice = await setChoice(u.id, b.scope, b.market, walletId);
  return ok({ scope: b.scope, choices: await choices(u.id, b.scope), wallets: await walletOptions(u.id), choice });
});
