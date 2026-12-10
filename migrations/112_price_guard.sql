-- A broken price tick (one coin suddenly priced 17,000x higher) made the owner's holdings show $16.7 billion.
-- 1) Repair: coins whose saved price is more than 20x away from their typical price over the last 3 days go back to it,
--    and the broken chart bars / account-value records from the last day are removed.
-- 2) Guard: a single price update that jumps more than 20x up or down is held back. If the new level keeps repeating
--    for 15 minutes (3+ updates), it's accepted as a real move (meme-coin moonshots still come through).

WITH med AS (
  SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m
    FROM price_bars WHERE ts > now() - interval '3 days' AND timeframe IN ('5m','1h') AND close > 0 GROUP BY asset_id HAVING count(*) >= 5),
fixed AS (
  UPDATE assets a SET last_price = med.m, price_source = 'repaired', price_updated_at = now()
    FROM med WHERE a.id = med.asset_id AND a.last_price > 0 AND (a.last_price > med.m * 20 OR a.last_price < med.m / 20)
  RETURNING a.symbol, a.id)
INSERT INTO system_events (source, level, message, data)
SELECT 'prices', 'warn', 'Repaired broken prices', jsonb_build_object('assets', jsonb_agg(fixed.symbol)) FROM fixed HAVING count(*) > 0;

DELETE FROM price_bars b USING (
  SELECT asset_id, percentile_cont(0.5) WITHIN GROUP (ORDER BY close) AS m
    FROM price_bars WHERE ts > now() - interval '3 days' AND timeframe IN ('5m','1h') AND close > 0 GROUP BY asset_id HAVING count(*) >= 5) med
 WHERE b.asset_id = med.asset_id AND b.ts > now() - interval '1 day' AND (b.close > med.m * 20 OR b.close < med.m / 20);

DELETE FROM portfolio_snapshots s USING (
  SELECT user_id, is_paper, percentile_cont(0.5) WITHIN GROUP (ORDER BY total_value) AS m
    FROM portfolio_snapshots WHERE ts > now() - interval '7 days' GROUP BY user_id, is_paper HAVING count(*) >= 5) med
 WHERE s.user_id = med.user_id AND s.is_paper = med.is_paper AND s.ts > now() - interval '1 day' AND med.m > 0 AND s.total_value > med.m * 20;

ALTER TABLE assets ADD COLUMN IF NOT EXISTS price_hold NUMERIC;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS price_hold_since TIMESTAMPTZ;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS price_hold_n INT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION assets_price_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.last_price IS NULL OR OLD.last_price IS NULL OR OLD.last_price <= 0 OR NEW.last_price <= 0
     OR NEW.last_price IS NOT DISTINCT FROM OLD.last_price THEN
    RETURN NEW;
  END IF;
  IF NEW.last_price > OLD.last_price * 20 OR NEW.last_price < OLD.last_price / 20 THEN
    -- The same new level again (within 2x): count it; accept it once it has held for 15 minutes and 3+ updates.
    IF OLD.price_hold IS NOT NULL AND NEW.last_price BETWEEN OLD.price_hold / 2 AND OLD.price_hold * 2 THEN
      IF now() - OLD.price_hold_since >= interval '15 minutes' AND OLD.price_hold_n >= 3 THEN
        NEW.price_hold := NULL; NEW.price_hold_since := NULL; NEW.price_hold_n := 0;
        RETURN NEW;
      END IF;
      NEW.price_hold := OLD.price_hold; NEW.price_hold_since := OLD.price_hold_since; NEW.price_hold_n := OLD.price_hold_n + 1;
    ELSE
      NEW.price_hold := NEW.last_price; NEW.price_hold_since := now(); NEW.price_hold_n := 1;
    END IF;
    -- Keep the last good price until the jump is confirmed.
    NEW.last_price := OLD.last_price; NEW.change_24h := OLD.change_24h; NEW.price_updated_at := OLD.price_updated_at;
  ELSE
    NEW.price_hold := NULL; NEW.price_hold_since := NULL; NEW.price_hold_n := 0;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS assets_price_guard_trg ON assets;
CREATE TRIGGER assets_price_guard_trg BEFORE UPDATE OF last_price ON assets FOR EACH ROW EXECUTE FUNCTION assets_price_guard();

-- Chart bars: a bar more than 20x away from the coin's (guarded) price is not saved.
CREATE OR REPLACE FUNCTION price_bars_guard() RETURNS trigger AS $$
DECLARE p NUMERIC;
BEGIN
  SELECT last_price INTO p FROM assets WHERE id = NEW.asset_id;
  IF p IS NOT NULL AND p > 0 AND NEW.close > 0 AND (NEW.close > p * 20 OR NEW.close < p / 20) THEN
    IF TG_OP = 'UPDATE' THEN RETURN OLD; END IF;
    RETURN NULL;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS price_bars_guard_trg ON price_bars;
CREATE TRIGGER price_bars_guard_trg BEFORE INSERT OR UPDATE ON price_bars FOR EACH ROW EXECUTE FUNCTION price_bars_guard();
