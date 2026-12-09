-- Lock-screen notifications: only "profit made" by default. Accounts still on the old default (everything on) move to
-- profits only; anyone who already picked their own choices keeps them. Security (sign-ins, password) stays on.
ALTER TABLE users ALTER COLUMN push_prefs SET DEFAULT '{"trades":"off","profits":true,"alerts":false,"approvals":false,"bots":false,"auton":false,"allsee":false,"mimic":false,"money":false,"security":true,"summary":false,"other":false}';
UPDATE users SET push_prefs = '{"trades":"off","profits":true,"alerts":false,"approvals":false,"bots":false,"auton":false,"allsee":false,"mimic":false,"money":false,"security":true,"summary":false,"other":false}'
 WHERE push_prefs = '{"trades":"real","profits":true,"alerts":true,"bots":true,"allsee":true,"mimic":true,"other":true}'::jsonb;
