-- AllSee: loop for a set length of time (then the coin stops being bought again). NULL = loop forever.
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS loop_until TIMESTAMPTZ;
