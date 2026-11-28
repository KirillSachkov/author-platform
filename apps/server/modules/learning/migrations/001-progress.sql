CREATE TABLE learning_lessons (
 account_id text NOT NULL, material uuid NOT NULL, completed boolean NOT NULL DEFAULT false,
 last_block uuid, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id, material)
);
CREATE TABLE learning_positions (
 account_id text NOT NULL, recording uuid NOT NULL, seconds double precision NOT NULL CHECK(seconds >= 0 AND seconds < 'Infinity'),
 PRIMARY KEY(account_id, recording)
);
