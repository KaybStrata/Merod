-- Options (paper): contract details on the asset row; options allowed by default.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS option_meta JSONB;
CREATE INDEX IF NOT EXISTS assets_option_expiry_idx ON assets (((option_meta->>'expiry'))) WHERE asset_class='option';
ALTER TABLE trading_permissions ALTER COLUMN allowed_asset_classes SET DEFAULT '{stock,etf,crypto,option}';
UPDATE trading_permissions SET allowed_asset_classes = array_append(allowed_asset_classes, 'option') WHERE NOT ('option' = ANY(allowed_asset_classes));
