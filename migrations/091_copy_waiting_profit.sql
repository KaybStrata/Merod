-- Mimic: a copied sell held by your "only sell in profit" rule waits (and is retried) instead of failing.
ALTER TABLE copy_trade_events DROP CONSTRAINT IF EXISTS copy_trade_events_status_check;
ALTER TABLE copy_trade_events ADD CONSTRAINT copy_trade_events_status_check CHECK (status IN ('copied','pending_approval','skipped','failed','watched','waiting_profit'));
-- Past sells that "failed" only because of the profit rule are waiting again (retried for 7 days from when they happened).
UPDATE copy_trade_events SET status='waiting_profit' WHERE status='failed' AND side='sell' AND reason ILIKE '%only selling in profit%' AND created_at > now() - interval '7 days';
