CREATE TABLE delegation_connections (
    account_id text PRIMARY KEY,
    fingerprint text NOT NULL UNIQUE CHECK (fingerprint ~ '^[0-9a-f]{64}$')
);
