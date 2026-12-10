-- Trading wallets: Talk mode and each AllSee pick which e-wallet pays for their crypto and stock buys, so they don't
-- take from main trading cash. NULL wallet_id = main cash (picked on purpose). No row = not picked yet (Merod asks).
CREATE TABLE IF NOT EXISTS trading_wallet_choice (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope      TEXT NOT NULL,                         -- 'talk' or 'allsee:N'
  market     TEXT NOT NULL CHECK (market IN ('crypto', 'stock')),
  wallet_id  UUID REFERENCES e_wallets(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, scope, market)
);
-- Coins/shares an e-wallet paid for: when they sell, that share of the money goes back to the e-wallet.
CREATE TABLE IF NOT EXISTS wallet_lots (
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_id  UUID NOT NULL REFERENCES e_wallets(id) ON DELETE CASCADE,
  account_id UUID NOT NULL,
  asset_id   UUID NOT NULL,
  order_id   UUID,
  qty        NUMERIC NOT NULL,
  cost_usd   NUMERIC NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_lots_open_idx ON wallet_lots (account_id, asset_id, id) WHERE qty > 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS funding_wallet_id UUID;
