-- Bots trained on links: every link (YouTube, article, website…) a bot has learned from, unlimited, added any time —
-- also while it runs. The bot's settings are re-derived from all of its links together (newest wins on conflicts).
CREATE TABLE IF NOT EXISTS bot_training (
  bot_id       UUID NOT NULL REFERENCES trading_bots(id) ON DELETE CASCADE,
  material_id  UUID NOT NULL REFERENCES training_materials(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bot_id, material_id)
);
CREATE INDEX IF NOT EXISTS bot_training_bot_idx ON bot_training (bot_id, created_at DESC);
-- "Make a bot from these links": the links wait here until the bot is created (e.g. when its plan card is approved).
CREATE TABLE IF NOT EXISTS bot_training_pending (
  id           BIGSERIAL PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prompt       TEXT NOT NULL,
  material_ids UUID[] NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bot_training_pending_idx ON bot_training_pending (user_id, created_at DESC);
