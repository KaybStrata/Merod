import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";

test("mimic a public wallet: a coin Merod hasn't listed is added from DEX Screener and copied; whale-size copies are scaled to fit", async () => {
  const u = await newUser();
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const wallet = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
  const mint = `Mint${randomUUID().replace(/-/g, "").slice(0, 36)}`.slice(0, 44);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  await q(`INSERT INTO copy_follows (follower_id, kind, wallet_network, wallet_address, label, account_id, sizing, percent, fixed_usd, max_trade_usd, max_daily_usd, copy_sells, include_external, include_paper, created_at)
           VALUES ($1,'wallet','solana',$2,'Solana test',$3,'percent',100,0,0,0,true,false,false, now() - interval '1 hour')`, [u, wallet, acct.id]);
  const prevKey = process.env.HELIUS_API_KEY; process.env.HELIUS_API_KEY = "test-key";
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const s = String(url);
    if (s.includes("api.helius.xyz")) return new Response(JSON.stringify([{
      signature: `sig${randomUUID()}`, timestamp: Math.floor(Date.now() / 1000) - 60,
      // The whale bought 50,000,000 tokens at ~$0.01 = $500,000, far more than the $100k paper account.
      tokenTransfers: [{ mint, tokenAmount: 50_000_000, toUserAccount: wallet, fromUserAccount: "pool" }, { mint: "So11111111111111111111111111111111111111112", tokenAmount: 3000, fromUserAccount: wallet, toUserAccount: "pool" }],
    }]), { status: 200 });
    if (s.includes("api.dexscreener.com/tokens/v1/solana/")) return new Response(JSON.stringify([{ baseToken: { address: mint, symbol: "NEWT", name: "New Token" }, priceUsd: "0.01", liquidity: { usd: 250000 }, volume: { h24: 1e6 }, priceChange: { h24: 12 }, dexId: "raydium", pairCreatedAt: Date.now() - 86_400_000 }]), { status: 200 });
    return new Response("{}", { status: 503 });
  }) as any;
  try {
    const { processCopyTrading } = await import("@/server/copy/service");
    await processCopyTrading();
    const asset = await one<any>("SELECT id, symbol, last_price FROM assets WHERE identifier=$1", [mint]);
    assert.ok(asset, "the unknown coin was added to the catalog");
    assert.equal(asset.symbol, "NEWT");
    const ev = await one<any>("SELECT e.* FROM copy_trade_events e JOIN copy_follows f ON f.id=e.follow_id WHERE f.follower_id=$1 ORDER BY e.id DESC LIMIT 1", [u]);
    assert.ok(ev, "an event was recorded");
    assert.equal(ev.status, "copied", `${ev.status}: ${ev.reason}`);
    assert.match(ev.reason ?? "", /Scaled down: the wallet traded \$500000/);
    assert.match(ev.reason ?? "", /capped at your \$1000 max order/, "and fits the account's max-order limit");
    assert.equal(Number(ev.copy_notional), 1000);
  } finally {
    globalThis.fetch = real;
    if (prevKey === undefined) delete process.env.HELIUS_API_KEY; else process.env.HELIUS_API_KEY = prevKey;
    await q("UPDATE users SET role='user' WHERE id=$1", [u]);
    // Don't leave the test coin behind (other tests pick "top Solana meme coins" from the catalog).
    await cleanupTestCoins();
  }
});

async function cleanupTestCoins() {
  // Retire the test coins (other tests and their orders may reference them): marked demo_data with no price, which every
  // catalog query ignores.
  await q(`UPDATE assets SET risk_flags = array_append(array_remove(risk_flags, 'demo_data'), 'demo_data'), last_price = NULL, categories = '{}'
            WHERE symbol='NEWT' AND name='New Token' AND identifier LIKE 'Mint%'`);
}

test("mimic budget (“put $100 in each”) caps money in play per wallet; a copied sell only sells what that copy bought", async () => {
  const u = await newUser();
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const wallet = "7WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWQ";
  const mint = `Mint${randomUUID().replace(/-/g, "").slice(0, 36)}`.slice(0, 44);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const f = (await one<any>(`INSERT INTO copy_follows (follower_id, kind, wallet_network, wallet_address, label, account_id, sizing, percent, fixed_usd, max_trade_usd, max_daily_usd, budget_usd, copy_sells, include_external, include_paper, created_at)
           VALUES ($1,'wallet','solana',$2,'Budget test',$3,'fixed',100,60,0,0,100,true,false,false, now() - interval '1 hour') RETURNING id`, [u, wallet, acct.id]))!;
  const SOL = "So11111111111111111111111111111111111111112";
  let swaps: any[] = [];
  const swap = (side: "buy" | "sell", amount: number, ago: number) => ({ signature: `sig${randomUUID()}`, timestamp: Math.floor(Date.now() / 1000) - ago,
    tokenTransfers: side === "buy" ? [{ mint, tokenAmount: amount, toUserAccount: wallet, fromUserAccount: "pool" }, { mint: SOL, tokenAmount: 1, fromUserAccount: wallet, toUserAccount: "pool" }]
      : [{ mint, tokenAmount: amount, fromUserAccount: wallet, toUserAccount: "pool" }, { mint: SOL, tokenAmount: 1, toUserAccount: wallet, fromUserAccount: "pool" }] });
  const prevKey = process.env.HELIUS_API_KEY; process.env.HELIUS_API_KEY = "test-key";
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const s = String(url);
    if (s.includes("api.helius.xyz")) return new Response(JSON.stringify(swaps), { status: 200 });
    if (s.includes("api.dexscreener.com/tokens/v1/solana/")) return new Response(JSON.stringify([{ baseToken: { address: mint, symbol: "NEWT", name: "New Token" }, priceUsd: "1", liquidity: { usd: 250000 }, volume: { h24: 1e6 }, priceChange: { h24: 1 }, dexId: "raydium", pairCreatedAt: Date.now() - 86_400_000 }]), { status: 200 });
    return new Response("{}", { status: 503 });
  }) as any;
  try {
    const { processCopyTrading } = await import("@/server/copy/service");
    // Two buys of $60 each against a $100 budget: the 2nd is trimmed to the $40 left.
    swaps = [swap("buy", 100, 120), swap("buy", 100, 90)];
    await processCopyTrading();
    const spent = await one<any>("SELECT COALESCE(SUM(filled_quantity*avg_fill_price),0) AS s FROM orders WHERE source='copy' AND source_ref=$1 AND side='buy'", [f.id]);
    assert.ok(Number(spent.s) <= 100.01 && Number(spent.s) > 90, `money in play stays within the $100 budget: ${spent.s}`);
    // The account also holds the same coin from elsewhere (a bot): a copied full sell must leave that alone.
    const asset = (await one<any>("SELECT id FROM assets WHERE identifier=$1", [mint]))!;
    await q("UPDATE positions SET quantity = quantity + 500 WHERE account_id=$1 AND asset_id=$2", [acct.id, asset.id]);
    await q("UPDATE copy_follows SET last_checked_at = NULL WHERE id=$1", [f.id]);
    swaps = [swap("sell", 200, 30)];
    await processCopyTrading();
    const pos = await one<any>("SELECT quantity FROM positions WHERE account_id=$1 AND asset_id=$2", [acct.id, asset.id]);
    assert.ok(Math.abs(Number(pos.quantity) - 500) < 1, `only the copy's coins were sold; the other 500 stay: ${pos.quantity}`);
  } finally {
    globalThis.fetch = real;
    if (prevKey === undefined) delete process.env.HELIUS_API_KEY; else process.env.HELIUS_API_KEY = prevKey;
    await q("UPDATE users SET role='user' WHERE id=$1", [u]);
    await cleanupTestCoins();
  }
});

test("mimic reads wallet swaps from Birdeye (no Helius needed) and copies them", async () => {
  const u = await newUser();
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const wallet = "5WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWB";
  const mint = `Mint${randomUUID().replace(/-/g, "").slice(0, 36)}`.slice(0, 44);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const f = (await one<any>(`INSERT INTO copy_follows (follower_id, kind, wallet_network, wallet_address, label, account_id, sizing, percent, fixed_usd, max_trade_usd, max_daily_usd, copy_sells, include_external, include_paper, created_at)
           VALUES ($1,'wallet','solana',$2,'Birdeye test',$3,'fixed',100,25,0,0,true,false,false, now() - interval '1 hour') RETURNING id`, [u, wallet, acct.id]))!;
  const prevCfg = await one<any>("SELECT * FROM provider_configs WHERE provider_id='birdeye' AND environment='production'");
  await q(`INSERT INTO provider_configs (provider_id, environment, status, enabled) VALUES ('birdeye','production','production_connected',true)
           ON CONFLICT (provider_id, environment) DO UPDATE SET status='production_connected', enabled=true`);
  const prevB = process.env.BIRDEYE_API_KEY, prevH = process.env.HELIUS_API_KEY;
  process.env.BIRDEYE_API_KEY = "test-birdeye"; delete process.env.HELIUS_API_KEY;
  let heliusCalled = false;
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const s = String(url);
    if (s.includes("api.helius.xyz")) { heliusCalled = true; return new Response("{}", { status: 429 }); }
    if (s.includes("public-api.birdeye.so/trader/txs/seek_by_time")) return new Response(JSON.stringify({ success: true, data: { items: [{
      tx_hash: `bird${randomUUID()}`, block_unix_time: Math.floor(Date.now() / 1000) - 60,
      quote: { symbol: "SOL", address: "So11111111111111111111111111111111111111112", ui_change_amount: -1, price: 150 },
      base: { symbol: "NEWT", address: mint, ui_change_amount: 15000, price: 0.01 },
    }] } }), { status: 200 });
    if (s.includes("api.dexscreener.com/tokens/v1/solana/")) return new Response(JSON.stringify([{ baseToken: { address: mint, symbol: "NEWT", name: "New Token" }, priceUsd: "0.01", liquidity: { usd: 250000 }, volume: { h24: 1e6 }, priceChange: { h24: 1 }, dexId: "raydium", pairCreatedAt: Date.now() - 86_400_000 }]), { status: 200 });
    return new Response("{}", { status: 503 });
  }) as any;
  try {
    const { processCopyTrading } = await import("@/server/copy/service");
    await processCopyTrading();
    const ev = await one<any>("SELECT status, reason, side, copy_notional FROM copy_trade_events WHERE follow_id=$1 ORDER BY id DESC LIMIT 1", [f.id]);
    assert.ok(ev, `an event was recorded (last_error: ${(await one<any>("SELECT last_error FROM copy_follows WHERE id=$1", [f.id]))?.last_error})`);
    assert.equal(ev.status, "copied", `${ev.status}: ${ev.reason}`);
    assert.equal(ev.side, "buy");
    assert.equal(Number(ev.copy_notional), 25);
    assert.equal(heliusCalled, false, "Helius isn't used when Birdeye answers");
  } finally {
    globalThis.fetch = real;
    if (prevB === undefined) delete process.env.BIRDEYE_API_KEY; else process.env.BIRDEYE_API_KEY = prevB;
    if (prevH !== undefined) process.env.HELIUS_API_KEY = prevH;
    if (prevCfg) await q("UPDATE provider_configs SET status=$1, enabled=$2 WHERE provider_id='birdeye' AND environment='production'", [prevCfg.status, prevCfg.enabled]);
    else await q("DELETE FROM provider_configs WHERE provider_id='birdeye' AND environment='production'");
    await q("UPDATE users SET role='user' WHERE id=$1", [u]);
    await cleanupTestCoins();
  }
});

test("a copied sell at a loss waits for profit (your profit-only rule) instead of failing, and sells once it's above cost", async () => {
  const u = await newUser();
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0, sell_only_in_profit=true, min_profit_pct=0 WHERE user_id=$1", [u]);
  const wallet = "3WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWP";
  const mint = `Mint${randomUUID().replace(/-/g, "").slice(0, 36)}`.slice(0, 44);
  const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
  const f = (await one<any>(`INSERT INTO copy_follows (follower_id, kind, wallet_network, wallet_address, label, account_id, sizing, percent, fixed_usd, max_trade_usd, max_daily_usd, copy_sells, include_external, include_paper, created_at)
           VALUES ($1,'wallet','solana',$2,'Profit test',$3,'fixed',100,50,0,0,true,false,false, now() - interval '1 hour') RETURNING id`, [u, wallet, acct.id]))!;
  const SOL = "So11111111111111111111111111111111111111112";
  let swaps: any[] = [], price = "1";
  const swap = (side: "buy" | "sell", ago: number) => ({ signature: `sig${randomUUID()}`, timestamp: Math.floor(Date.now() / 1000) - ago,
    tokenTransfers: side === "buy" ? [{ mint, tokenAmount: 100, toUserAccount: wallet, fromUserAccount: "pool" }, { mint: SOL, tokenAmount: 1, fromUserAccount: wallet, toUserAccount: "pool" }]
      : [{ mint, tokenAmount: 100, fromUserAccount: wallet, toUserAccount: "pool" }, { mint: SOL, tokenAmount: 1, toUserAccount: wallet, fromUserAccount: "pool" }] });
  const prevKey = process.env.HELIUS_API_KEY; process.env.HELIUS_API_KEY = "test-key";
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any) => {
    const s = String(url);
    if (s.includes("api.helius.xyz")) return new Response(JSON.stringify(swaps), { status: 200 });
    if (s.includes("api.dexscreener.com/tokens/v1/solana/")) return new Response(JSON.stringify([{ baseToken: { address: mint, symbol: "NEWT", name: "New Token" }, priceUsd: price, liquidity: { usd: 250000 }, volume: { h24: 1e6 }, priceChange: { h24: 1 }, dexId: "raydium", pairCreatedAt: Date.now() - 86_400_000 }]), { status: 200 });
    return new Response("{}", { status: 503 });
  }) as any;
  try {
    const { processCopyTrading, retryWaitingCopySells } = await import("@/server/copy/service");
    swaps = [swap("buy", 120)];
    await processCopyTrading();
    const asset = (await one<any>("SELECT id FROM assets WHERE identifier=$1", [mint]))!;
    // The wallet sells while the coin is down 20%: the copy waits (no failed / rejected order).
    await q("UPDATE assets SET last_price=0.8, price_updated_at=now() WHERE id=$1", [asset.id]); price = "0.8";
    await q("UPDATE copy_follows SET last_checked_at=NULL WHERE id=$1", [f.id]);
    swaps = [swap("sell", 30)];
    await processCopyTrading();
    const ev = await one<any>("SELECT status, reason FROM copy_trade_events WHERE follow_id=$1 AND side='sell' ORDER BY id DESC LIMIT 1", [f.id]);
    assert.equal(ev.status, "waiting_profit", ev.reason);
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM orders WHERE user_id=$1 AND side='sell' AND status='rejected'", [u]))!.n, 0, "no rejected order");
    // Price recovers above cost: the waiting sell goes through.
    await q("UPDATE assets SET last_price=1.3, price_updated_at=now() WHERE id=$1", [asset.id]); price = "1.3";
    assert.equal(await retryWaitingCopySells(), 1);
    const after = await one<any>("SELECT status FROM copy_trade_events WHERE follow_id=$1 AND side='sell' ORDER BY id DESC LIMIT 1", [f.id]);
    assert.equal(after.status, "copied");
  } finally {
    globalThis.fetch = real;
    if (prevKey === undefined) delete process.env.HELIUS_API_KEY; else process.env.HELIUS_API_KEY = prevKey;
    await q("UPDATE users SET role='user' WHERE id=$1", [u]);
    await cleanupTestCoins();
  }
});
