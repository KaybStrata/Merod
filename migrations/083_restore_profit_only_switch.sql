-- 082 handed "only sell in profit" from the Settings switch to the user's skill, but an edited skill whose wording Merod
-- didn't recognise left nothing holding losing sales (bots then sold positions they had been holding). Put the switch back
-- on wherever 082 turned it off (any user with an active skill/point/rule that talks about selling and profit).
UPDATE risk_settings r SET sell_only_in_profit = true
 WHERE NOT sell_only_in_profit AND EXISTS (
   SELECT 1 FROM skills s WHERE s.user_id = r.user_id AND s.active AND (s.expires_at IS NULL OR s.expires_at > now())
     AND s.instructions ~* 'sell' AND s.instructions ~* '(profit|loss|green|red)');
