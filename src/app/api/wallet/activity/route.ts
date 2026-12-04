import { requireUser } from "@/server/auth";
import { ok, route } from "@/server/http";
import { q } from "@/server/db";

/**
 * Wallet & Funding activity: deposits, withdrawals, paper money added, accounts connected, and trades per account,
 * each marked 🧪 paper or 💵 real, plus totals for the window.
 * GET ?filter=all|money|deposits|withdrawals|trades|accounts|real|paper&seconds=<window>
 */
export const GET = route(async (req) => {
  const u = await requireUser();
  const sp = new URL(req.url).searchParams;
  const filter = sp.get("filter") ?? "all";
  const secs = Math.min(10 * 365 * 86_400, Math.max(60, Number(sp.get("seconds")) || 7 * 86_400));
  const since = new Date(Date.now() - secs * 1000);
  const want = (k: "money" | "trades" | "accounts") => filter === "all" || filter === "real" || filter === "paper" || filter === k || (k === "money" && (filter === "deposits" || filter === "withdrawals"));
  const isPaper = `(t.kind='paper' OR t.metadata->>'environment'='sandbox')`;
  const [money, trades, accts] = await Promise.all([
    want("money") ? q<any>(`SELECT f.id, f.direction, f.rail, f.amount, f.amount_usd, f.status, f.status_reason, f.tx_hash, f.created_at, f.updated_at, t.label, t.id AS account_id, ${isPaper} AS paper
        FROM funding_requests f JOIN trading_accounts t ON t.id=f.account_id WHERE f.user_id=$1 AND f.created_at > $2
        ${filter === "deposits" ? "AND f.direction='deposit'" : filter === "withdrawals" ? "AND f.direction='withdrawal'" : ""} ORDER BY f.created_at DESC LIMIT 200`, [u.id, since]) : Promise.resolve([]),
    want("trades") ? q<any>(`SELECT o.id, o.side, o.source, o.filled_quantity, o.avg_fill_price, o.realized_pnl, o.fees_usd, o.updated_at, a.symbol, t.label, ${isPaper} AS paper
        FROM orders o JOIN trading_accounts t ON t.id=o.account_id JOIN assets a ON a.id=o.asset_id
       WHERE o.user_id=$1 AND o.status IN ('filled','partially_filled') AND o.updated_at > $2 ORDER BY o.updated_at DESC LIMIT 200`, [u.id, since]) : Promise.resolve([]),
    want("accounts") ? q<any>(`SELECT t.id, t.label, t.kind, t.provider_id, t.status, t.created_at, ${isPaper} AS paper, (t.metadata->>'watch_only')::boolean AS watch_only
        FROM trading_accounts t WHERE t.user_id=$1 AND t.created_at > $2 ORDER BY t.created_at DESC LIMIT 50`, [u.id, since]) : Promise.resolve([]),
  ]);
  const usd = (n: number) => `$${Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  let items: any[] = [
    ...money.map((f) => ({
      id: `f${f.id}`, at: f.updated_at ?? f.created_at, paper: f.paper, kind: f.direction, amount: Number(f.amount_usd ?? f.amount) * (f.direction === "deposit" ? 1 : -1),
      title: `${f.direction === "deposit" ? (f.paper ? "Added paper money" : "Deposit") : (f.paper ? "Took out paper money" : "Withdrawal")} ${usd(Number(f.amount_usd ?? f.amount))} ${f.direction === "deposit" ? "to" : "from"} ${f.label}`,
      status: f.status, body: [f.rail === "paper" ? "Virtual money, no real money moved" : f.rail === "ach" ? "Bank transfer" : "Crypto transfer", f.status_reason, f.tx_hash ? `tx ${String(f.tx_hash).slice(0, 10)}…` : null].filter(Boolean).join(" · "),
    })),
    ...trades.map((o) => ({
      id: `o${o.id}`, at: o.updated_at, paper: o.paper, kind: "trade", amount: o.side === "sell" && o.realized_pnl != null ? Number(o.realized_pnl) : null,
      title: `${o.side === "buy" ? "Bought" : "Sold"} ${Number(o.filled_quantity).toPrecision(4)} ${o.symbol} @ ${usd(Number(o.avg_fill_price))} in ${o.label}`,
      status: "filled", body: `via ${o.source}${Number(o.fees_usd) ? ` · fee ${usd(Number(o.fees_usd))}` : ""}`,
    })),
    ...accts.map((t) => ({ id: `a${t.id}`, at: t.created_at, paper: t.paper, kind: "account", amount: null, title: `Connected ${t.label}`, status: t.status, body: `${t.kind}${t.watch_only ? " · watch-only (can't trade)" : ""}` })),
  ];
  if (filter === "real") items = items.filter((i) => !i.paper);
  if (filter === "paper") items = items.filter((i) => i.paper);
  items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const sum = (f: (i: any) => boolean) => Math.round(items.filter(f).reduce((s, i) => s + (Number(i.amount) || 0), 0) * 100) / 100;
  return ok({
    items: items.slice(0, 300),
    summary: {
      realIn: sum((i) => !i.paper && i.kind === "deposit"), realOut: -sum((i) => !i.paper && i.kind === "withdrawal"),
      paperIn: sum((i) => i.paper && i.kind === "deposit"), paperOut: -sum((i) => i.paper && i.kind === "withdrawal"),
      realProfit: sum((i) => !i.paper && i.kind === "trade"), paperProfit: sum((i) => i.paper && i.kind === "trade"),
      trades: items.filter((i) => i.kind === "trade").length,
    },
  });
});
