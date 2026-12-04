-- 2FA codes work once: remember the last 30-second step used, so a code can't be replayed inside its window.
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;
