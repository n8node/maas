-- +goose Up
ALTER TABLE plans
    ADD COLUMN IF NOT EXISTS api_requests_per_day INT NOT NULL DEFAULT 1000;

UPDATE plans
SET api_requests_per_day = CASE
    WHEN price_monthly_rub > 0 THEN 100000
    ELSE 1000
END
WHERE api_requests_per_day = 1000;

ALTER TABLE payments
    ALTER COLUMN currency SET DEFAULT 'USD';

UPDATE payments
SET currency = 'USD'
WHERE currency IS NULL OR UPPER(currency) = 'RUB';

-- +goose Down
UPDATE payments
SET currency = 'RUB'
WHERE currency IS NULL OR UPPER(currency) = 'USD';

ALTER TABLE payments
    ALTER COLUMN currency SET DEFAULT 'RUB';

ALTER TABLE plans
    DROP COLUMN IF EXISTS api_requests_per_day;
