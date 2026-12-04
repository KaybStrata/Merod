-- Speed: indexes for the hottest lookups (activity feed, bot pages, per-bot profit, the auto gainer).
CREATE INDEX IF NOT EXISTS bot_logs_bot_id_idx ON bot_activity_logs (bot_id, id DESC);
CREATE INDEX IF NOT EXISTS orders_user_updated_idx ON orders (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS orders_source_sells_idx ON orders (source, source_ref, updated_at DESC) WHERE side='sell' AND status IN ('filled','partially_filled');
CREATE INDEX IF NOT EXISTS executions_time_idx ON executions (executed_at DESC);
CREATE INDEX IF NOT EXISTS price_alerts_open_idx ON price_alerts (asset_id) WHERE triggered_at IS NULL;
