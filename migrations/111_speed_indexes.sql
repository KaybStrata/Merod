-- merod:no-transaction
-- Faster pages: bot stats, portfolio and per-coin history read these instead of scanning every order. Built without
-- locking (trading keeps running while they build). A half-built index from an earlier try is dropped first.
DROP INDEX CONCURRENTLY IF EXISTS orders_bot_ref_idx;
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_bot_ref_idx ON orders (source_ref, updated_at DESC) WHERE source = 'bot';
DROP INDEX CONCURRENTLY IF EXISTS orders_user_filled_idx;
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_user_filled_idx ON orders (user_id) INCLUDE (asset_id, provider_id, source, is_paper, realized_pnl, filled_quantity, avg_fill_price) WHERE status = 'filled';
DROP INDEX CONCURRENTLY IF EXISTS orders_acct_asset_upd_idx;
CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_acct_asset_upd_idx ON orders (account_id, asset_id, updated_at DESC);
