-- Learning can now run every minute or every second: every_min becomes fractional (1/60 = every second).
ALTER TABLE trade_recording DROP CONSTRAINT IF EXISTS trade_recording_every_min_check;
ALTER TABLE trade_recording ALTER COLUMN every_min TYPE NUMERIC USING every_min::numeric;
ALTER TABLE trade_recording ADD CONSTRAINT trade_recording_every_min_check CHECK (every_min >= 0.0166);
