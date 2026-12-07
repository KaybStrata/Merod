-- AllSee sell rules: sell when a trade's profit reaches $X, or at a price you set on a holding (whichever comes first, with the % target).
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS take_profit_usd NUMERIC NOT NULL DEFAULT 0;
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS target_price NUMERIC;
