import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { newUser, freshPrices } from "./helpers";
import { one, q } from "@/server/db";

test("AllSee: scans signals, buys what 2+ agree on, sells at take-profit and learns which signals paid", async () => {
  const { setAllSee, runAllSee, scan, allSeeView } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  // A liquid mover (momentum) that another Merod trader just bought (merod_buying): two signals agree.
  const a = (await one<any>("SELECT id, symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  const prev = await one<any>("SELECT change_24h, volume_24h, last_price FROM assets WHERE id=$1", [a.id]);
  await q("UPDATE assets SET change_24h=199.9, volume_24h=5e8, price_updated_at=now() WHERE id=$1", [a.id]);
  const other = await newUser();
  const oacct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [other]))!;
  const o = (await one<any>(`INSERT INTO orders (user_id, account_id, asset_id, provider_id, idempotency_key, source, side, order_type, quantity, is_paper, status, filled_quantity, avg_fill_price)
     VALUES ($1,$2,$3,'paper',$4,'manual','buy','market',1,true,'filled',1,$5) RETURNING id`, [other, oacct.id, a.id, randomUUID(), a.last_price]))!;
  await q("INSERT INTO executions (order_id, provider_fill_id, quantity, price, fee_usd) VALUES ($1,$2,1,$3,0)", [o.id, randomUUID(), a.last_price]);
  try {
    const c = (await scan(u)).find((x) => x.assetId === a.id)!;
    assert.ok(c, "SOL is seen");
    assert.deepEqual(c.signals.map((s) => s.key).sort(), ["merod_buying", "momentum"]);
    await setAllSee(u, { active: true, tradeUsd: 25, takeProfitPct: 5, minScore: 0.5 });
    const r1: any = await runAllSee(u);
    assert.match(r1.notes.join(" "), /Bought \$25\.00 of SOL/, JSON.stringify(r1));
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.equal(t.symbol, "SOL");
    // Price rises 10%: take-profit sells and the two signals learn from the win.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.1]);
    const r2: any = await runAllSee(u);
    assert.match(r2.notes.join(" "), /Sold SOL \+\$/, JSON.stringify(r2));
    const v: any = await allSeeView(u);
    assert.equal(v.frames[2].wins, 1);
    assert.deepEqual(v.weights.map((w: any) => [w.signal, w.trades, w.wins]).sort(), [["merod_buying", 1, 1], ["momentum", 1, 1]]);
  } finally {
    await q("UPDATE assets SET change_24h=$2, volume_24h=$3, last_price=$4 WHERE id=$1", [a.id, prev.change_24h, prev.volume_24h, prev.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee Top 20 loop: picks top meme coins + stocks, buys $100 each, sells at the target and buys again", async () => {
  const { setAllSee, runAllSee } = await import("@/server/allsee");
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const meme = (await one<any>("SELECT id, symbol, change_24h, volume_24h, categories, price_updated_at, last_price FROM assets WHERE venue='solana' AND 'meme' = ANY(categories) AND last_price > 0 AND NOT ('demo_data'=ANY(risk_flags)) LIMIT 1"))!;
  await q("UPDATE assets SET change_24h=299, volume_24h=9e9, price_updated_at=now() WHERE id=$1", [meme.id]);
  try {
    await setAllSee(u, { top20Active: true, top20Usd: 100, top20TpPct: 0.02 });
    const r1: any = await runAllSee(u);
    assert.match(r1.notes.join(" "), /Top 20 refreshed/, JSON.stringify(r1));
    assert.match(r1.notes.join(" "), new RegExp(`Top 20: bought \\$100 of ${meme.symbol}`), JSON.stringify(r1));
    const lot = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND kind='top20' AND asset_id=$2 AND status='open'", [u, meme.id]))!;
    // +1% (well above +0.02% plus fees): it sells, then buys again on the next round.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [meme.id, Number(lot.entry_px) * 1.01]);
    const r2: any = await runAllSee(u);
    assert.match(r2.notes.join(" "), new RegExp(`Top 20: sold ${meme.symbol} \\+\\$`), JSON.stringify(r2));
    assert.match(r2.notes.join(" "), new RegExp(`Top 20: bought \\$100 of ${meme.symbol}`), "loops: buys it again");
  } finally {
    await q("UPDATE assets SET change_24h=$2, volume_24h=$3, last_price=$4 WHERE id=$1", [meme.id, meme.change_24h, meme.volume_24h, meme.last_price]);
    await q("UPDATE allsee_settings SET top20_active=false WHERE user_id=$1", [u]);
  }
});

test("AllSee buying controls: copycat names skipped, watch-only doesn't buy, Buy button buys, sells at $ profit or your price", async () => {
  const { setAllSee, runAllSee, buyNow, setTargetPrice, isLookalike } = await import("@/server/allsee");
  assert.ok(isLookalike("BITGOIN") && isLookalike("ETHEREM") && isLookalike("BITCOINU"));
  assert.ok(!isLookalike("BTC") && !isLookalike("BONK") && !isLookalike("SOLANA"));
  const u = await newUser(); await freshPrices();
  await q("UPDATE risk_settings SET block_risky_tokens=false, min_liquidity_usd=0, max_daily_spend_usd=0 WHERE user_id=$1", [u]);
  const a = (await one<any>("SELECT id, symbol, last_price FROM assets WHERE symbol='SOL' LIMIT 1"))!;
  try {
    await setAllSee(u, { active: true, autoBuy: false, tradeUsd: 20, takeProfitPct: 50, takeProfitUsd: 1 });
    await runAllSee(u);
    assert.equal((await one<any>("SELECT count(*)::int AS n FROM allsee_trades WHERE user_id=$1", [u]))!.n, 0, "watch only: nothing bought");
    assert.match(await buyNow(u, a.id), /Bought \$20\.00 of SOL \(paper\)/);
    const t = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    // +10% on $20 = $2 profit ≥ the $1 target (the 50% target isn't reached): sells.
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t.entry_px) * 1.1]);
    const r: any = await runAllSee(u);
    assert.match(r.notes.join(" "), /Sold SOL/, JSON.stringify(r));
    assert.match((await one<any>("SELECT close_reason FROM allsee_trades WHERE id=$1", [t.id]))!.close_reason, /Profit reached \$/);
    // Your price: set a sell price just above entry on a new holding.
    await setAllSee(u, { takeProfitUsd: 0 });
    await buyNow(u, a.id);
    const t2 = (await one<any>("SELECT * FROM allsee_trades WHERE user_id=$1 AND status='open'", [u]))!;
    assert.match(await setTargetPrice(u, t2.id, Number(t2.entry_px) * 1.02), /sells when it reaches/);
    await q("UPDATE assets SET last_price=$2, price_updated_at=now() WHERE id=$1", [a.id, Number(t2.entry_px) * 1.03]);
    await runAllSee(u);
    assert.match((await one<any>("SELECT close_reason FROM allsee_trades WHERE id=$1", [t2.id]))!.close_reason ?? "", /Reached your sell price/);
  } finally {
    await q("UPDATE assets SET last_price=$2 WHERE id=$1", [a.id, a.last_price]);
    await q("UPDATE allsee_settings SET active=false WHERE user_id=$1", [u]);
  }
});
