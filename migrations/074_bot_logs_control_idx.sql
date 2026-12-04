-- Activity feed "Switches": only the instruction/control log lines (auto switch changes), per bot, newest first.
CREATE INDEX IF NOT EXISTS bot_logs_control_idx ON bot_activity_logs (bot_id, created_at DESC) WHERE level IN ('instruction','control');
