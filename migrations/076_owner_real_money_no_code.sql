-- Owner-only: trade with real money without typing a 2FA code each time (turned on once with a code).
ALTER TABLE users ADD COLUMN IF NOT EXISTS real_money_no_code boolean NOT NULL DEFAULT false;
