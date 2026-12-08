-- Sub-accounts (profiles) under one Merod login, like Netflix profiles: each is its own trader (own paper account,
-- bots, AllSee, P&L) and uses the main account's API keys. Sessions remember the main login so you can switch back.
ALTER TABLE users ADD COLUMN IF NOT EXISTS parent_user_id UUID REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_color TEXT;
CREATE INDEX IF NOT EXISTS users_parent_idx ON users (parent_user_id) WHERE parent_user_id IS NOT NULL;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS home_user_id UUID REFERENCES users(id) ON DELETE CASCADE;
