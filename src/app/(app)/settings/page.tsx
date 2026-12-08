"use client";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { User, ShieldCheck, KeyRound, Gauge, Bell, Palette, CreditCard, Database, OctagonX, Download, Plus, Sun, Moon, Cpu, Wallet, ArrowRight, Sparkles } from "lucide-react";
import { api, useApi } from "@/lib/api";
import { Badge, Button, Card, Empty, Input, Select, Skeleton, Toggle, cx, useToast } from "@/components/ui";
import { UserApiKeys } from "@/components/UserApiKeys";
import { AccountTab as AccountTabUI, ChangePassword } from "@/components/settings/AccountSecurity";
import { SecurityOverview, useSecurityScore, Panel } from "@/components/settings/SecurityOverview";
import { usePageTitle, useShell, TALK_FLAG } from "@/components/shell/context";
import { InterfaceSettings } from "@/components/talk/InterfaceSettings";
import { LockScreenCard } from "@/components/LockScreenNotifications";

const TABS = [
  { id: "account", label: "Profile", icon: User }, { id: "security", label: "Security", icon: ShieldCheck },
  { id: "keys", label: "Broker & AI keys", icon: KeyRound }, { id: "risk", label: "Risk limits", icon: Gauge },
  { id: "interface", label: "Interface", icon: Sparkles }, { id: "notifications", label: "Notifications", icon: Bell }, { id: "appearance", label: "Appearance", icon: Palette },
  { id: "billing", label: "Billing", icon: CreditCard }, { id: "data", label: "Data & export", icon: Database },
];
/** Old links (?tab=trading etc.) still land on the right tab. */
/** The Interface tab (Classic | Talk) exists only when Talk mode is switched on for the deployment. */
const VISIBLE = TABS.filter((t) => t.id !== "interface" || TALK_FLAG);
const ALIAS: Record<string, string> = { trading: "risk", automation: "risk", accounts: "keys", ai: "keys", apikeys: "keys", privacy: "data" };

function SettingsInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const { user } = useShell();
  const raw = sp.get("tab") ?? "security";
  const tab = VISIBLE.some((t) => t.id === (ALIAS[raw] ?? raw)) ? (ALIAS[raw] ?? raw) : "security";
  const { data, error, loading, refresh } = useApi<any>("/api/settings");
  const score = useSecurityScore(data);
  usePageTitle({ section: "Account · Settings", title: "Security & keys", accent: "keys" });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="-mx-1 flex max-w-full gap-0.5 overflow-x-auto px-1" aria-label="Settings sections">
          {VISIBLE.map((t) => (
            <button key={t.id} onClick={() => router.replace(`/settings?tab=${t.id}`)}
              className={cx("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium", tab === t.id ? "nav-active" : "text-muted hover:bg-panel-2 hover:text-text")}>
              <t.icon className={cx("size-3.5", tab === t.id ? "text-accent-2" : "text-faint")} />{t.label}
            </button>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          {data && <span className={cx("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold", score.score === 100 ? "border-up/40 text-up" : "border-warn/40 text-warn")}><ShieldCheck className="size-3.5" /> Security score <span className="num">{score.score}</span></span>}
          <a href="/api/settings/audit?format=csv" className="hidden h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12.5px] text-muted hover:text-text sm:flex"><Download className="size-3.5" /> Download audit log</a>
          <Link href="/broker-keys#my-keys" className="flex h-8 items-center gap-1.5 rounded-lg bg-grad px-3 text-[12.5px] font-semibold text-bg"><Plus className="size-3.5" /> Add key</Link>
        </div>
      </div>
      {loading && !data ? <Skeleton className="h-72" /> : error ? <Empty title="Couldn't load settings">{error}</Empty> : (
        <div className="min-w-0">
          {tab === "account" && <AccountTab data={data} refresh={refresh} />}
          {tab === "security" && (
            <div className="space-y-4">
              <SecurityOverview data={data} refresh={refresh} owner={user.role === "super_admin"} score={score} />
              <ChangePassword needs2fa={!!data.user.totp_enabled} />
            </div>
          )}
          {tab === "keys" && <KeysTab data={data} refresh={refresh} />}
          {tab === "risk" && <div className="space-y-4"><TradingTab data={data} /><RiskTab data={data} refresh={refresh} /><AutomationTab data={data} refresh={refresh} /></div>}
          {tab === "interface" && <InterfaceSettings />}
          {tab === "notifications" && <div className="space-y-4"><LockScreenCard /><NotificationsTab data={data} refresh={refresh} /></div>}
          {tab === "appearance" && <AppearanceTab data={data} refresh={refresh} />}
          {tab === "billing" && <BillingTab />}
          {tab === "data" && <div className="space-y-4"><PrivacyTab data={data} refresh={refresh} /><DataTab /></div>}
        </div>
      )}
    </div>
  );
}

function KeysTab({ data, refresh }: any) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        {[
          { href: "/broker-keys", icon: KeyRound, title: "Broker & exchange keys", text: "Alpaca, Coinbase, Kraken, Binance and more. Your own accounts only." },
          { href: "/ai-keys", icon: Cpu, title: "AI keys", text: "Claude or ChatGPT keys, and which model reads your prompts." },
          { href: "/wallet", icon: Wallet, title: "Connected accounts & wallets", text: "Connect a tested key as an account, or add a Merod Wallet." },
        ].map((c) => (
          <Link key={c.href} href={c.href} className="surface group rounded-2xl p-4 hover:border-accent/40">
            <c.icon className="size-5 text-accent-2" />
            <div className="mt-2 flex items-center gap-1 text-[14px] font-semibold">{c.title}<ArrowRight className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100" /></div>
            <p className="mt-1 text-[12px] text-muted">{c.text}</p>
          </Link>
        ))}
      </div>
      <AiTab data={data} refresh={refresh} />
      <UserApiKeys />
    </div>
  );
}

function AppearanceTab({ data, refresh }: any) {
  const [theme, setTheme] = useState<"dark" | "light">(data.profile.theme === "light" ? "light" : "dark");
  const { save, busy } = useSave(refresh);
  useEffect(() => { const t = document.documentElement.dataset.theme; if (t === "light" || t === "dark") setTheme(t); }, []);
  async function pick(t: "dark" | "light") {
    setTheme(t); document.documentElement.dataset.theme = t;
    try { localStorage.setItem("merod-theme", t); } catch {}
    await save("theme", { theme: t }, t === "dark" ? "Dark theme" : "Light theme");
  }
  return (
    <Panel title="Appearance" icon={Palette} sub="Merod's black and champagne-gold theme, or a light version.">
      <div className="grid max-w-xl grid-cols-2 gap-3">
        {(["dark", "light"] as const).map((t) => (
          <button key={t} disabled={busy} onClick={() => pick(t)} className={cx("rounded-2xl border p-3 text-left", theme === t ? "border-accent bg-accent-soft" : "border-line hover:border-line-2")}>
            <div className={cx("h-20 rounded-xl border", t === "dark" ? "border-[#262420] bg-[#0a0908]" : "border-[#e7e0d3] bg-[#f7f4ee]")}>
              <div className={cx("m-2 h-2 w-16 rounded", t === "dark" ? "bg-[#d6b37a]" : "bg-[#a77b3c]")} />
              <div className={cx("mx-2 h-8 rounded-lg", t === "dark" ? "bg-[#131210]" : "bg-white")} />
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-[13px] font-semibold">{t === "dark" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}{t === "dark" ? "Dark" : "Light"}{theme === t && <Badge tone="accent" className="ml-auto">Active</Badge>}</div>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function BillingTab() {
  return (
    <Panel title="Billing" icon={CreditCard} sub="Plan and payments">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line/70 bg-bg-2/40 p-4">
        <div><div className="text-[14px] font-semibold">Merod · Free</div><p className="mt-0.5 text-[12px] text-muted">Every feature is open to you now. Paid plans aren&apos;t available yet: pricing and premium data still need review before launch.</p></div>
        <Badge tone="up">Current plan</Badge>
      </div>
      <p className="mt-3 text-[11.5px] text-faint">Trading fees, if any, are shown on each order before you confirm it. No card is stored on Merod.</p>
    </Panel>
  );
}

function DataTab() {
  return (
    <Panel title="Data & export" icon={Database} sub="Download a copy of your records.">
      <ul className="space-y-2 text-[13px]">
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/70 bg-bg-2/40 px-3 py-2.5">
          <span><span className="font-medium">Audit log</span><span className="block text-[11.5px] text-muted">Every settings change, key, 2FA event and trade action on your account (CSV, newest first, up to 5,000 rows).</span></span>
          <a href="/api/settings/audit?format=csv"><Button size="sm"><Download className="size-3.5" /> Download CSV</Button></a>
        </li>
        <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/70 bg-bg-2/40 px-3 py-2.5">
          <span><span className="font-medium">Orders, fills and receipts</span><span className="block text-[11.5px] text-muted">Funding history and receipts are on Wallet & Funds; trade history on Analytics.</span></span>
          <Link href="/wallet"><Button size="sm" variant="ghost">Open Wallet & Funds</Button></Link>
        </li>
      </ul>
    </Panel>
  );
}

function useSave(refresh: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return {
    busy,
    save: async (section: string, values: any, msg = "Saved") => {
      setBusy(true);
      try { await api("/api/settings", { method: "PATCH", json: { section, values } }); toast(msg, "up"); refresh(); return true; }
      catch (e: any) { toast(e.body?.issues?.[0] ? `${e.body.issues[0].path}: ${e.body.issues[0].message}` : e.message, "down"); return false; }
      finally { setBusy(false); }
    },
  };
}

function AccountTab({ data, refresh }: any) {
  const { save, busy } = useSave(refresh);
  return <AccountTabUI data={data} save={save} busy={busy} refresh={refresh} />;
}

function TradingTab({ data }: any) {
  return (
    <Card title="Trading preferences">
      <div className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-warn/30 bg-warn-soft px-4 py-3">
          <div><div className="font-medium text-warn">Paper trading (simulated)</div><div className="text-xs text-warn/80">All orders use virtual funds and are clearly marked as simulated.</div></div>
          <Badge tone="warn">Active</Badge>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3">
          <div><div className="font-medium">Live trading (real money)</div><div className="text-xs text-muted">Real-money orders go to a connected real account (Alpaca live, an exchange, or a Merod Wallet) when the Real money switch is on and 2FA is set up. You pick Paper or Real money on each order.</div></div>
          <Link href="/wallet"><Button size="sm">Accounts</Button></Link>
        </div>
        <p className="text-xs text-muted">Default mode: <b>{data.user.trading_mode}</b>. Your own broker paper accounts (connected with your keys) also count as paper.</p>
      </div>
    </Card>
  );
}

function RiskTab({ data, refresh }: any) {
  const r = data.risk;
  const [v, setV] = useState({ max_order_usd: +r.max_order_usd, max_daily_spend_usd: +r.max_daily_spend_usd, max_daily_loss_usd: +r.max_daily_loss_usd, max_slippage_bps: +r.max_slippage_bps,
    min_liquidity_usd: +r.min_liquidity_usd, max_price_age_sec: +r.max_price_age_sec, block_risky_tokens: r.block_risky_tokens, trading_halted: r.trading_halted, never_block: !!r.never_block,
    entry_filters: r.entry_filters !== false, coin_memory: r.coin_memory !== false, regime_aware: r.regime_aware !== false, news_aware: r.news_aware !== false, vol_sizing: r.vol_sizing !== false,
    liquidity_pct: Number(r.liquidity_pct ?? 1), auto_pause_losers: !!r.auto_pause_losers, pause_after_losses: Number(r.pause_after_losses ?? 5),
    sell_only_in_profit: !!r.sell_only_in_profit, min_profit_pct: Number(r.min_profit_pct ?? 0.5) });
  const { save, busy } = useSave(refresh);
  const num = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: Number(e.target.value) });
  return (
    <div className="space-y-4">
      <Card title="Emergency stop" icon={<OctagonX className="size-4 text-down" />}>
        <p className="text-sm text-muted">When engaged, the trading engine rejects every new order and all bots halt. Takes effect immediately.</p>
        <Button className="mt-3" variant={v.trading_halted ? "secondary" : "danger"} loading={busy}
          onClick={async () => { const next = { ...v, trading_halted: !v.trading_halted }; if (await save("risk", next, next.trading_halted ? "Emergency stop engaged" : "Trading re-enabled")) setV(next); }}>
          {v.trading_halted ? "Release emergency stop" : "Engage emergency stop"}</Button>
        {v.trading_halted && <Badge tone="down" className="ml-3">Trading halted</Badge>}
      </Card>
      <Card title="Risk limits (apply to every manual, prompt, shortcut and bot order)">
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Max order size (USD)" type="number" value={v.max_order_usd} onChange={num("max_order_usd")} hint="0 = no limit" />
          <Input label="Max daily spend (USD)" type="number" value={v.max_daily_spend_usd} onChange={num("max_daily_spend_usd")} hint="0 = no limit" />
          <Input label="Max daily realized loss (USD)" type="number" value={v.max_daily_loss_usd} onChange={num("max_daily_loss_usd")} hint="0 = no limit" />
          <Input label="Max slippage (basis points)" type="number" value={v.max_slippage_bps} onChange={num("max_slippage_bps")} hint="100 bps = 1%" />
          <Input label="Min token liquidity (USD)" type="number" value={v.min_liquidity_usd} onChange={num("min_liquidity_usd")} />
          <Input label="Reject prices older than (seconds)" type="number" value={v.max_price_age_sec} onChange={num("max_price_age_sec")} />
        </div>
        <div className="mt-5 rounded-xl border border-line p-3">
          <div className="text-[13px] font-semibold">Trade quality (bots)</div>
          <p className="mb-2 text-[11.5px] text-muted">Checks every bot buy goes through. Each one skips or resizes a buy — it never stops prompts or your own orders.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Toggle checked={!!v.entry_filters} onChange={(b) => setV({ ...v, entry_filters: b })} label="Entry filters: skip coins up 80%+ in 24h or flagged rug / honeypot / scam" />
            <Toggle checked={!!v.coin_memory} onChange={(b) => setV({ ...v, coin_memory: b })} label="Coin memory: skip coins that lost on your last 3 sells" />
            <Toggle checked={!!v.regime_aware} onChange={(b) => setV({ ...v, regime_aware: b })} label="Market regime: no new buys while the market crashes (BTC −8% / SPY −3%)" />
            <Toggle checked={!!v.news_aware} onChange={(b) => setV({ ...v, news_aware: b })} label="News mood: skip buys on clearly bad news" />
            <Toggle checked={!!v.vol_sizing} onChange={(b) => setV({ ...v, vol_sizing: b })} label="Volatility sizing: smaller buys on wild coins, bigger on steady ones" />
            <Toggle checked={!!v.auto_pause_losers} onChange={(b) => setV({ ...v, auto_pause_losers: b })} label={`Auto-pause losers: pause a bot after ${v.pause_after_losses ?? 5} losing sells in a row`} />
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <Input label="Liquidity sizing: max % of a coin's liquidity per buy (0 = off)" type="number" value={v.liquidity_pct} onChange={num("liquidity_pct")} />
            <Input label="Losing sells in a row before auto-pause" type="number" value={v.pause_after_losses} onChange={num("pause_after_losses")} />
          </div>
        </div>
        <div className="mt-4"><Toggle checked={!!v.never_block} onChange={(b) => setV({ ...v, never_block: b })} label="Never block bots and prompts: limits, risk screening and approval waits can't stop them from buying and selling (paper orders bigger than your cash are resized to what you have). Manual orders, your emergency stop, your own skills and real-money legal checks still apply." /></div>
        <div className="mt-4"><Toggle checked={v.block_risky_tokens} onChange={(b) => setV({ ...v, block_risky_tokens: b })} label="Block or require approval for tokens with risk flags (new, unverified, low liquidity)" /></div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <Toggle checked={v.sell_only_in_profit} onChange={(b) => setV({ ...v, sell_only_in_profit: b })} label="Bots and agents only sell in profit (stop-losses are held while this is on)" />
          {v.sell_only_in_profit && <Input className="w-40" label="Minimum profit (%)" type="number" value={v.min_profit_pct} onChange={num("min_profit_pct")} />}
        </div>
        <div className="mt-4 flex justify-end"><Button variant="primary" loading={busy} onClick={() => save("risk", v)}>Save limits</Button></div>
      </Card>
    </div>
  );
}

const MODES = [
  { id: "manual", title: "Manual Approval", text: "Every financial transaction needs your explicit confirmation — including prompts, shortcuts and bots." },
  { id: "auto_within_limits", title: "Automated Within Permissions", text: "Trades execute automatically only inside the limits below. Anything larger is rejected." },
  { id: "auto_until_approval", title: "Automated Until Approval Required", text: "Trades run automatically until one exceeds your limits or risk rules — then it waits for your approval." },
];
function AutomationTab({ data, refresh }: any) {
  const p = data.permissions;
  const [v, setV] = useState({ mode: p.mode, auto_max_order_usd: +p.auto_max_order_usd, auto_daily_cap_usd: +p.auto_daily_cap_usd, allow_ai_prompts: p.allow_ai_prompts,
    allow_bots: p.allow_bots, allow_shortcuts: p.allow_shortcuts, allowed_asset_classes: p.allowed_asset_classes as string[] });
  const { save, busy } = useSave(refresh);
  const toggleClass = (c: string) => setV({ ...v, allowed_asset_classes: v.allowed_asset_classes.includes(c) ? v.allowed_asset_classes.filter((x) => x !== c) : [...v.allowed_asset_classes, c] });
  return (
    <Card title="Automation permissions">
      <p className="mb-4 text-sm text-muted">These controls can only be changed by you in a signed-in session. AI agents, bots and shortcuts can never modify their own permissions. Every change is recorded in the audit log.</p>
      <div className="grid gap-2 md:grid-cols-3">
        {MODES.map((m) => (
          <button key={m.id} onClick={() => setV({ ...v, mode: m.id })} className={cx("rounded-xl border p-3 text-left", v.mode === m.id ? "border-accent bg-accent-soft" : "border-line hover:border-line-2")}>
            <div className="text-sm font-semibold">{m.title}</div><div className="mt-1 text-xs text-muted">{m.text}</div>
          </button>
        ))}
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Input label="Automatic: max per order (USD)" type="number" value={v.auto_max_order_usd} onChange={(e) => setV({ ...v, auto_max_order_usd: Number(e.target.value) })} hint="0 = no limit" />
        <Input label="Automatic: max per day (USD)" type="number" value={v.auto_daily_cap_usd} onChange={(e) => setV({ ...v, auto_daily_cap_usd: Number(e.target.value) })} hint="0 = no limit" />
      </div>
      <div className="mt-4 flex flex-wrap gap-5">
        <Toggle checked={v.allow_ai_prompts} onChange={(b) => setV({ ...v, allow_ai_prompts: b })} label="AI prompt trading" />
        <Toggle checked={v.allow_bots} onChange={(b) => setV({ ...v, allow_bots: b })} label="Trading bots" />
        <Toggle checked={v.allow_shortcuts} onChange={(b) => setV({ ...v, allow_shortcuts: b })} label="Shortcut buttons" />
      </div>
      <div className="mt-4"><div className="mb-1 text-xs font-medium text-muted">Allowed asset classes</div>
        <div className="flex flex-wrap gap-2">{["stock", "etf", "crypto", "option"].map((c) => (
          <button key={c} onClick={() => toggleClass(c)} className={cx("rounded-full border px-3 py-1 text-xs capitalize", v.allowed_asset_classes.includes(c) ? "border-accent bg-accent-soft text-text" : "border-line text-muted")}>{c}</button>
        ))}</div></div>
      <div className="mt-4 flex justify-end"><Button variant="primary" loading={busy} onClick={() => save("automation", v, "Automation permissions updated")}>Save permissions</Button></div>
    </Card>
  );
}

function NotificationsTab({ data, refresh }: any) {
  const [v, setV] = useState({ fills: true, bots: true, alerts: true, social: true, email: false, ...(data.profile.notification_prefs ?? {}) });
  const { save, busy } = useSave(refresh);
  return (
    <Card title="Notification settings">
      <div className="space-y-3">
        <Toggle checked={v.fills} onChange={(b) => setV({ ...v, fills: b })} label="Order fills and approvals" />
        <Toggle checked={v.bots} onChange={(b) => setV({ ...v, bots: b })} label="Bot activity and errors" />
        <Toggle checked={v.alerts} onChange={(b) => setV({ ...v, alerts: b })} label="Price and watchlist alerts" />
        <Toggle checked={v.social} onChange={(b) => setV({ ...v, social: b })} label="Follows, comments and mentions" />
        <Toggle checked={v.email} onChange={(b) => setV({ ...v, email: b })} disabled label={<span>Email delivery <span className="text-xs text-faint">(requires an email provider — not configured)</span></span>} />
      </div>
      <div className="mt-4 flex justify-end"><Button variant="primary" loading={busy} onClick={() => save("notifications", v)}>Save</Button></div>
    </Card>
  );
}

function AiTab({ data, refresh }: any) {
  const [provider, setProvider] = useState<string>(data.profile.ai_provider);
  const [model, setModel] = useState<string>(data.profile.ai_model);
  const models = data.ai.models[provider] ?? [];
  useEffect(() => { if (!models.some((m: any) => m.id === model)) setModel(models[0]?.id ?? ""); }, [provider]); // eslint-disable-line
  const { save, busy } = useSave(refresh);
  return (
    <Card title="AI model preferences">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="anthropic">Anthropic Claude {data.ai.available.anthropic ? "" : "(not connected)"}</option>
          <option value="openai">OpenAI {data.ai.available.openai ? "" : "(not connected)"}</option>
          <option value="merod">Merod rule parser (no AI)</option>
        </Select>
        <Select label="Model" value={model} onChange={(e) => setModel(e.target.value)}>{models.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}</Select>
      </div>
      {!data.ai.available[provider] && <p className="mt-3 text-xs text-warn">This provider isn't connected yet; prompts fall back to Merod's rule parser. You can paste your own key in “My API keys”.</p>}
      <p className="mt-3 text-xs text-muted">AI only interprets your instructions into a structured plan. It never sees credentials or wallet keys, and every plan passes the Universal Trading Engine's checks.</p>
      <div className="mt-4 flex justify-end"><Button variant="primary" loading={busy} onClick={() => save("ai", { ai_provider: provider, ai_model: model })}>Save</Button></div>
    </Card>
  );
}

function PrivacyTab({ data, refresh }: any) {
  const [v, setV] = useState({ is_public: data.profile.is_public, share_performance: data.profile.share_performance, allow_copy_trading: !!data.profile.allow_copy_trading });
  const { save, busy } = useSave(refresh);
  return (
    <Card title="Privacy">
      <div className="space-y-4">
        <div><Toggle checked={v.is_public} onChange={(b) => setV({ ...v, is_public: b, share_performance: b ? v.share_performance : false })} label="Public profile" />
          <p className="ml-11 text-xs text-muted">Others can view your profile and public posts.</p></div>
        <div><Toggle checked={v.share_performance} disabled={!v.is_public} onChange={(b) => setV({ ...v, share_performance: b })} label="Share verified trading performance" />
          <p className="ml-11 text-xs text-muted">With your consent, Merod shows win rate and realized P&L computed from your filled orders (paper and live shown separately), lists you on the leaderboard, and shows your active bot strategies (names and parameters only — never balances or account details).</p></div>
        <div><Toggle checked={v.allow_copy_trading} onChange={(b) => setV({ ...v, allow_copy_trading: b })} label="Let others copy my trades" />
          <p className="ml-11 text-xs text-muted">Approved copy traders automatically mirror the trades you make on Merod, and the trades you make in brokerage or exchange accounts you've connected here (Alpaca, Kraken, Coinbase), even if you place them outside Merod. They see the trade (asset, side, size and time), never your balances or keys. You'll be notified when someone starts copying you. Turn this off to stop all copying immediately.</p></div>
      </div>
      <div className="mt-4 flex justify-end"><Button variant="primary" loading={busy} onClick={() => save("privacy", v)}>Save</Button></div>
    </Card>
  );
}

export default function SettingsPage() { return <Suspense><SettingsInner /></Suspense>; }
