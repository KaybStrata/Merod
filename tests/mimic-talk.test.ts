import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { mimicTalk, isMimicTalk } from "@/server/copy/talk";

test("Mimic in Talk: status, trades, pause/resume and budget work from the prompt box (owner only)", async () => {
  const u = await newUser();
  await q("UPDATE users SET role='super_admin' WHERE id=$1", [u]);
  try {
    const acct = (await one<any>("SELECT id FROM trading_accounts WHERE user_id=$1 AND kind='paper'", [u]))!;
    const f = (await one<any>(`INSERT INTO copy_follows (follower_id, kind, wallet_network, wallet_address, label, account_id, sizing, percent, fixed_usd, max_trade_usd, max_daily_usd, copy_sells, include_external, include_paper, last_error)
      VALUES ($1,'wallet','solana','9936TestWalletAddrxxxxxxxxxxxxxxxxxL3QK','Solana 9936…L3QK',$2,'percent',100,0,0,0,true,false,false,'helius: HTTP 429: max usage reached') RETURNING id`, [u, acct.id]))!;
    await q(`INSERT INTO copy_trade_events (follow_id, leader_ref, origin, venue, symbol, side, leader_qty, leader_price, leader_at, status, reason) VALUES ($1,'r1','onchain','Solana wallet','DAO','buy',100,0.01,now(),'skipped','Copy size is under $1')`, [f.id]);
    assert.ok(isMimicTalk("how are my mimics doing?"));
    assert.ok(!isMimicTalk("copy the top 5 most profitable wallets, put $100 in each"), "starting new mimics is handled elsewhere");
    const s = (await mimicTalk(u, "how are my mimics doing?"))!;
    assert.match(s, /Mimic: 1 running of 1/);
    assert.match(s, /dashboard\.helius\.dev/, "the Helius fix is in the answer");
    const tr = (await mimicTalk(u, "show my mimic trades"))!;
    assert.match(tr, /BUY DAO/);
    assert.match(await mimicTalk(u, "pause mimic 9936") ?? "", /Paused (Solana 9936…L3QK|all 1 mimics)/);
    assert.equal((await one<any>("SELECT status FROM copy_follows WHERE id=$1", [f.id]))!.status, "paused");
    assert.match(await mimicTalk(u, "resume mimic all") ?? "", /Resumed all 1 mimics/);
    assert.match(await mimicTalk(u, "set mimic budget to $100") ?? "", /Budget set to \$100\.00/);
    assert.equal(Number((await one<any>("SELECT budget_usd FROM copy_follows WHERE id=$1", [f.id]))!.budget_usd), 100);
    assert.match(await mimicTalk(u, "set mimic budget for 9936 to $150") ?? "", /Budget set to \$150\.00/, "the wallet number isn't read as the amount");
  } finally { await q("UPDATE users SET role='user' WHERE id=$1", [u]); }
});
