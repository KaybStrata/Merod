-- Top X loop: how many meme coins and how many stocks it picks (was fixed at 10 + 10).
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top_coins INT NOT NULL DEFAULT 10;
ALTER TABLE allsee_settings ADD COLUMN IF NOT EXISTS top_stocks INT NOT NULL DEFAULT 10;
