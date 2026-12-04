-- "Only sell in profit" means any profit unless a minimum is named. The +0.5% default Merod used to add is removed
-- (only where it was still the untouched default).
ALTER TABLE risk_settings ALTER COLUMN min_profit_pct SET DEFAULT 0;
UPDATE risk_settings SET min_profit_pct = 0 WHERE min_profit_pct = 0.5;
-- Skills used to flip the Settings → Risk switch on, so turning the skill off didn't stop it. Now skills enforce their own
-- rule while they're on; where an active profit-only skill exists, hand control back to it.
UPDATE risk_settings r SET sell_only_in_profit = false
 WHERE sell_only_in_profit AND EXISTS (
   SELECT 1 FROM skills s WHERE s.user_id = r.user_id AND s.active AND (s.expires_at IS NULL OR s.expires_at > now())
     AND s.instructions ~* '(only|just)\s+sell[^.]{0,40}(profit|profitable|green|gain)|(never|don.?t|do not)\s+sell[^.]{0,40}(loss|red|unless|until)');
