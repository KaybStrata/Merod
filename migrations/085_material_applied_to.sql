-- Tomo's "Learned" library: what each link / file was taught to (bots, AI bots, Auton, a skill, Tomo's tips) and when.
ALTER TABLE training_materials ADD COLUMN IF NOT EXISTS applied_to JSONB NOT NULL DEFAULT '{}';
