-- "Jump in": move paper strategies to real money. A session remembers the questions Merod asked in a conversation
-- and the answers, so the follow-up message ("$500, 5 coins, 2% per loop") builds the plan.
CREATE TABLE IF NOT EXISTS jump_in_sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID,
  status          TEXT NOT NULL DEFAULT 'asking' CHECK (status IN ('asking','planned','done','cancelled')),
  answers         JSONB NOT NULL DEFAULT '{}',
  result          JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jump_in_sessions_user_idx ON jump_in_sessions(user_id, created_at DESC);
ALTER TABLE trading_bots ADD COLUMN IF NOT EXISTS jumped_from UUID;
