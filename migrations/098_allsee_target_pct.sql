-- AllSee: "sell at +X%" on one holding (next to "sell at $ price").
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS target_pct NUMERIC;
