-- AllSee buying controls: auto-buy or watch only, paper or real money, loop (buy again after selling), which markets.
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS auto_buy BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS real_money BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS loop BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS markets TEXT NOT NULL DEFAULT 'both' CHECK (markets IN ('both','crypto','stocks'));
