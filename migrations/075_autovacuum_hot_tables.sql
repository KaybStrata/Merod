-- These tables are rewritten many times a second (bot ticks, auto modes, heartbeats). Vacuum them as soon as a
-- small share of rows is dead, instead of the default 20%, so they stay small and fast to read.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['trading_bots','copy_follows','auto_modes','ai_learnings','assets','worker_heartbeats',
    'auton_settings','auto_trading','provider_configs','prompt_trading_defaults','agents','trade_recording','positions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I SET (autovacuum_vacuum_scale_factor = 0.01, autovacuum_vacuum_threshold = 200, autovacuum_analyze_scale_factor = 0.05, autovacuum_vacuum_cost_delay = 0)', t);
    END IF;
  END LOOP;
END $$;
