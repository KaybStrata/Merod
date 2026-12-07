-- AllSee "Top 20 loop": every N hours pick the top 10 Solana meme coins + top 10 stocks, buy $X each, sell each at +Y%, repeat.
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_active BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_every_hours NUMERIC NOT NULL DEFAULT 4;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_usd NUMERIC NOT NULL DEFAULT 100;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_tp_pct NUMERIC NOT NULL DEFAULT 0.02;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_basket JSONB NOT NULL DEFAULT '[]';
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top20_refreshed_at TIMESTAMPTZ;
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'scan';
