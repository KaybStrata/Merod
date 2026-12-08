-- Lock-screen notifications (Web Push): each device that said "Allow" (e.g. Merod on your iPhone Home Screen).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  device      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_ok_at  TIMESTAMPTZ,
  failures    INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);
-- Which kinds of news go to the lock screen (all on by default except every single fill).
ALTER TABLE users ADD COLUMN IF NOT EXISTS push_prefs JSONB NOT NULL DEFAULT '{"trades":"real","profits":true,"alerts":true,"bots":true,"allsee":true,"mimic":true,"other":true}';
-- Server keys for Web Push (made once, kept encrypted).
CREATE TABLE IF NOT EXISTS app_secrets (
  key         TEXT PRIMARY KEY,
  value_enc   TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
