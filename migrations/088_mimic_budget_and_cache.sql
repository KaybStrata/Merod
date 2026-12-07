-- Mimic: "put $100 in each wallet" = a budget per copied wallet (most of your money in play with that wallet at once; 0 = no budget).
ALTER TABLE copy_follows ADD COLUMN IF NOT EXISTS budget_usd NUMERIC NOT NULL DEFAULT 0;
-- Last good answers from outside data providers (e.g. Birdeye's top wallets), used when the provider is down or rate-limited.
CREATE TABLE IF NOT EXISTS provider_cache (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
