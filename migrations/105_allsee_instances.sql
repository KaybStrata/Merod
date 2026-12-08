-- Several AllSees per user (one per tab): each has its own on/off, settings, Top loop, holdings and P&L.
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS instance INT NOT NULL DEFAULT 1;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE allsee_settings DROP CONSTRAINT IF EXISTS allsee_settings_pkey;
ALTER TABLE allsee_settings ADD PRIMARY KEY (user_id, instance);
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS instance INT NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS allsee_trades_inst_idx ON allsee_trades (user_id, instance, status);
