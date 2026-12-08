-- A short note on an AllSee buy, e.g. "paper: real money isn't ready (Alpaca has $30)".
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS note TEXT;
