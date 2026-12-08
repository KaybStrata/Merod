-- Why an AllSee lot that reached its target hasn't sold yet (e.g. held by the profit-only rule until the price covers fees).
ALTER TABLE allsee_trades ADD COLUMN IF NOT EXISTS wait_reason TEXT;
