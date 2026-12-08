-- "Take profit as cash": move realized paper profit into an e-wallet by hand, tagged with where it was made (AllSee, Mimic, bots…).
ALTER TABLE e_wallet_entries ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE e_wallet_entries DROP CONSTRAINT IF EXISTS e_wallet_entries_kind_check;
ALTER TABLE e_wallet_entries ADD CONSTRAINT e_wallet_entries_kind_check CHECK (kind IN ('profit', 'from_trading', 'to_trading', 'transfer_in', 'transfer_out', 'take_profit'));
