-- AllSee: one bot that scans everything (your own results, the wallets you mimic, top wallets, other Merod traders,
-- the whole crypto + stock market, Tomo's lessons), trades the best setups and learns which signals really make money.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_source_check;
ALTER TABLE orders ADD CONSTRAINT orders_source_check CHECK (source IN ('manual','prompt','shortcut','bot','conditional','system','copy','auto','agent','signal','allsee'));

CREATE TABLE IF NOT EXISTS allsee_settings (
  user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  active          BOOLEAN NOT NULL DEFAULT false,
  budget_usd      NUMERIC NOT NULL DEFAULT 1000,   -- most money in play at once
  trade_usd       NUMERIC NOT NULL DEFAULT 50,     -- each buy
  max_open        INT NOT NULL DEFAULT 10,
  take_profit_pct NUMERIC NOT NULL DEFAULT 5,
  stop_loss_pct   NUMERIC NOT NULL DEFAULT 0,      -- 0 = none (your profit-only rule decides)
  min_score       NUMERIC NOT NULL DEFAULT 1.2,
  every_sec       INT NOT NULL DEFAULT 60,
  last_scan       JSONB NOT NULL DEFAULT '{}',
  last_run_at     TIMESTAMPTZ,
  next_run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS allsee_trades (
  id            BIGSERIAL PRIMARY KEY,
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id      UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  symbol        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','failed')),
  score         NUMERIC NOT NULL DEFAULT 0,
  signals       JSONB NOT NULL DEFAULT '[]',     -- [{key, strength, note}]
  buy_order_id  UUID,
  sell_order_id UUID,
  entry_px      NUMERIC,
  qty           NUMERIC,
  exit_px       NUMERIC,
  pnl           NUMERIC,
  pnl_pct       NUMERIC,
  close_reason  TEXT,
  opened_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS allsee_trades_user_idx ON allsee_trades (user_id, status, opened_at DESC);

-- What AllSee learned: how each kind of signal has really done (its weight in the score).
CREATE TABLE IF NOT EXISTS allsee_weights (
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signal   TEXT NOT NULL,
  trades   INT NOT NULL DEFAULT 0,
  wins     INT NOT NULL DEFAULT 0,
  sum_ret  NUMERIC NOT NULL DEFAULT 0,          -- sum of % returns
  weight   NUMERIC NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, signal)
);
