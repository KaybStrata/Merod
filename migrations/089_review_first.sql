-- "Review before anything runs": trades, new mimics and fleets you start from Talk show a review card (Approve / Edit /
-- Decline) instead of running straight away. Bots' own trades afterwards keep running on their own. On for the owner.
ALTER TABLE risk_settings ADD COLUMN IF NOT EXISTS review_first BOOLEAN NOT NULL DEFAULT false;
UPDATE risk_settings SET review_first = true WHERE user_id IN (SELECT id FROM users WHERE role='super_admin');
