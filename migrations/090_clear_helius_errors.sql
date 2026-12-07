-- Mimic now reads wallets from Birdeye first: clear the old Helius "max usage" errors so every wallet is re-checked at once.
UPDATE copy_follows SET last_error = NULL, last_checked_at = NULL WHERE last_error ILIKE 'helius%';
