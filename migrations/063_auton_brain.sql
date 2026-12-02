-- Auton's brain: Modo (built-in rules), ChatGPT, Claude, or all three voting on which setups to open.
ALTER TABLE auton_settings ADD COLUMN IF NOT EXISTS brain TEXT NOT NULL DEFAULT 'modo';
ALTER TABLE auton_settings DROP CONSTRAINT IF EXISTS auton_settings_brain_check;
ALTER TABLE auton_settings ADD CONSTRAINT auton_settings_brain_check CHECK (brain IN ('modo', 'openai', 'anthropic', 'all'));
