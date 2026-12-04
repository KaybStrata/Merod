import "./helpers";
import { test } from "node:test";
import assert from "node:assert/strict";
import { newUser, freshPrices } from "./helpers";
import { one, q } from "@/server/db";
import { cleanSpec, createSchedule, updateSchedule, describe as describeSpec, runDueSchedules } from "@/server/schedules";

test("Schedules form: trade on weekdays, edit it, and a one-time schedule runs once then turns itself off", async () => {
  await freshPrices();
  const u = await newUser();
  const s = await createSchedule(u, "buy $25 of SOL", cleanSpec({ kind: "weekly", hour: 9, minute: 30, weekdays: [1, 2, 3, 4, 5], tz: "America/New_York" }));
  assert.equal(s.label, "Weekdays at 9:30 AM (New York time)");
  const e = await updateSchedule(u, s.id, { prompt: "buy $40 of SOL, stop loss 5%", spec: cleanSpec({ kind: "interval", everyMin: 120, tz: "UTC" }) });
  assert.equal(e.prompt, "buy $40 of SOL, stop loss 5%"); assert.equal(e.label, "Every 2 hours");
  assert.throws(() => cleanSpec({ kind: "once", at: new Date(Date.now() - 3_600_000).toISOString(), tz: "UTC" }), /already passed/);
  assert.throws(() => cleanSpec({ kind: "weekly", hour: 9, weekdays: [], tz: "UTC" }), /at least one day/);
  assert.match(describeSpec({ kind: "once", at: "2030-01-02T15:00:00Z", tz: "UTC" }), /^Once on/);
  // One-time: due now → runs → turns itself off.
  const once = await createSchedule(u, "buy $10 of SOL", cleanSpec({ kind: "once", at: new Date(Date.now() + 30_000).toISOString(), tz: "UTC" }));
  await q("UPDATE prompt_schedules SET next_run_at=now() - interval '1 second' WHERE id=$1", [once.id]);
  await q("UPDATE prompt_schedules SET active=false WHERE user_id=$1 AND id<>$2", [u, once.id]);
  await runDueSchedules();
  const after = (await one<any>("SELECT active, runs, last_result FROM prompt_schedules WHERE id=$1", [once.id]))!;
  assert.equal(after.active, false, "turned itself off");
  assert.equal(after.runs, 1);
  assert.ok(after.last_result, "result recorded");
});
