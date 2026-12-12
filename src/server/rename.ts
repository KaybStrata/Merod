import "@/lib/server-only-shim";
import { one } from "./db";
import { HttpError } from "./errors";
import { audit } from "./audit";

/**
 * Rename anything you own, everywhere in Merod: bots, AI agents, fleets, Talk / Auton / chat tabs, AllSee tabs, sub-accounts,
 * e-wallets, strategies, maps, schedules, saved prompts, shortcuts, skills, sessions, watchlists, accounts and wallets.
 * Only the name changes. Each one is checked to be yours.
 */
const KINDS = {
  bot: { table: "trading_bots", col: "name", max: 80, label: "Bot" },
  agent: { table: "agents", col: "name", max: 80, label: "Agent" },
  fleet: { table: "agent_fleets", col: "name", max: 80, label: "Fleet" },
  conversation: { table: "ai_conversations", col: "title", max: 80, label: "Tab" },
  ewallet: { table: "e_wallets", col: "name", max: 40, label: "E-wallet" },
  strategy: { table: "strategies", col: "name", max: 80, label: "Strategy" },
  builder_strategy: { table: "builder_strategies", col: "name", max: 80, label: "Strategy" },
  auto_strategy: { table: "auto_strategies", col: "name", max: 80, label: "Strategy" },
  auto_task: { table: "auto_tasks", col: "name", max: 80, label: "Task" },
  map: { table: "strategy_maps", col: "name", max: 80, label: "Map" },
  schedule: { table: "prompt_schedules", col: "label", max: 80, label: "Schedule" },
  saved_prompt: { table: "saved_prompts", col: "title", max: 80, label: "Saved prompt" },
  shortcut: { table: "trading_shortcuts", col: "name", max: 60, label: "Shortcut" },
  shortcut_folder: { table: "shortcut_folders", col: "name", max: 60, label: "Folder" },
  skill: { table: "skills", col: "name", max: 80, label: "Skill" },
  session: { table: "trading_sessions", col: "title", max: 80, label: "Session" },
  watchlist: { table: "watchlists", col: "name", max: 60, label: "Watchlist" },
  account: { table: "trading_accounts", col: "label", max: 60, label: "Account" },
  wallet: { table: "connected_wallets", col: "label", max: 60, label: "Wallet" },
  brokerage: { table: "connected_brokerages", col: "label", max: 60, label: "Brokerage" },
  competition: { table: "agent_competitions", col: "name", max: 80, label: "Competition" },
} as const;
export type RenameKind = keyof typeof KINDS | "allsee" | "profile";
export const RENAME_KINDS = [...Object.keys(KINDS), "allsee", "profile"] as unknown as [RenameKind, ...RenameKind[]];

export async function renameThing(userId: string, homeUserId: string, kind: RenameKind, id: string, raw: string) {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) throw new HttpError(400, "Give it a name");
  if (kind === "profile") {
    const { renameProfile } = await import("./profiles");
    await renameProfile(homeUserId, id, name.slice(0, 30));
    return { kind, id, name: name.slice(0, 30) };
  }
  if (kind === "allsee") {
    const inst = Number(id);
    if (!Number.isInteger(inst) || inst < 1 || inst > 1000) throw new HttpError(400, "Unknown AllSee tab");
    const n = name.slice(0, 40);
    await one(`INSERT INTO allsee_settings (user_id, instance, name) VALUES ($1,$2,$3) ON CONFLICT (user_id, instance) DO UPDATE SET name=$3`, [userId, inst, n]);
    return { kind, id, name: n };
  }
  const k = KINDS[kind as keyof typeof KINDS];
  if (!k) throw new HttpError(400, "That can't be renamed");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Unknown item");
  const n = name.slice(0, k.max);
  if (kind === "ewallet" && await one("SELECT 1 FROM e_wallets WHERE user_id=$1 AND lower(name)=lower($2) AND id<>$3", [userId, n, id]))
    throw new HttpError(409, `You already have an e-wallet called ${n}`);
  const r = await one<any>(`UPDATE ${k.table} SET ${k.col}=$3 WHERE id=$1 AND user_id=$2 RETURNING id`, [id, userId, n]);
  if (!r) throw new HttpError(404, `${k.label} not found`);
  await audit({ actorType: "user", actorId: userId, userId, action: `${kind}.renamed`, target: id, data: { name: n } }).catch(() => {});
  return { kind, id, name: n };
}
