-- AllSee per-trade options: sell at $ profit, position size, loop (buy again after it sells, same settings).
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS target_usd NUMERIC;
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS size_usd NUMERIC;
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS loop BOOLEAN NOT NULL DEFAULT false;
