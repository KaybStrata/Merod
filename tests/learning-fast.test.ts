import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser } from "./helpers";
import { one, q } from "@/server/db";
import { setRecording, runDueRecordings } from "@/server/trade-updates";

test("Learning can run every second; quiet runs don't pile up updates", async () => {
  const u = await newUser();
  const r = await setRecording(u, { active: true, everyMin: 1 / 60 });
  assert.ok(Math.abs(Number(r.every_min) - 1 / 60) < 0.001);
  const next = await one<any>("SELECT extract(epoch from (next_run_at - now())) AS s FROM trade_recording WHERE user_id=$1", [u]);
  assert.ok(Number(next!.s) <= 1.5, "next run about a second away");
  await q("UPDATE trade_recording SET next_run_at = now() - interval '1 second' WHERE user_id=$1", [u]);
  await runDueRecordings();
  const n = await one<any>("SELECT count(*)::int AS n FROM trade_updates WHERE user_id=$1", [u]);
  assert.equal(n!.n, 0, "nothing traded → nothing recorded");
  const m = await setRecording(u, { active: true, everyMin: 1 });
  assert.equal(Number(m.every_min), 1);
});
