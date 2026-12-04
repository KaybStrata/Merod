-- Fast "profit made" lookups (Jump in, profit boxes, profit map): sells by user and date.
CREATE INDEX IF NOT EXISTS orders_user_sells_idx ON orders (user_id, updated_at DESC) WHERE side='sell' AND status IN ('filled','partially_filled');
