-- Talk → Learn → "Update": a review of everything profitable up to the moment it's pressed.
ALTER TABLE trade_updates DROP CONSTRAINT IF EXISTS trade_updates_source_check;
ALTER TABLE trade_updates ADD CONSTRAINT trade_updates_source_check CHECK (source IN ('manual', 'record', 'profit'));
