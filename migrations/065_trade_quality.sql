-- Trade quality switches (Settings → Trade quality). Owner asked for all of them on (2026-12-02); auto-pause losers off by default.
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS entry_filters BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS coin_memory BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS regime_aware BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS news_aware BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS vol_sizing BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS liquidity_pct NUMERIC NOT NULL DEFAULT 1;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS auto_pause_losers BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS pause_after_losses INTEGER NOT NULL DEFAULT 5;
-- A/B bot variants: a group of versions of one bot; after 24h / 10 sells each, the best keeps going.
CREATE TABLE IF NOT EXISTS bot_variants (
  group_id     UUID NOT NULL,
  bot_id       UUID PRIMARY KEY REFERENCES trading_bots(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL,
  base_amount  NUMERIC NOT NULL DEFAULT 100,
  winner       BOOLEAN,
  decided_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_variants_group_idx ON bot_variants (group_id);
-- Owner: trade quality on (asked 2026-12-02).
UPDATE risk_settings SET entry_filters=true, coin_memory=true, regime_aware=true, news_aware=true, vol_sizing=true, liquidity_pct=1 WHERE user_id IN (SELECT id FROM users WHERE role='super_admin');
