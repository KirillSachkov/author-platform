CREATE TABLE commerce_club_consents (
 parent_attempt uuid PRIMARY KEY REFERENCES commerce_attempts,
 account_id text NOT NULL, terminal text NOT NULL, amount integer NOT NULL CHECK(amount>0),
 agreed_on timestamptz NOT NULL DEFAULT now(), agreed_date date NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','active','cancelled','declined','prepaid','refunded')),
 stopped_at timestamptz, next_due timestamptz, parent_payment text, rebill_id text,
 declined_notified boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX commerce_club_current ON commerce_club_consents(account_id) WHERE state IN ('pending','active');
CREATE TABLE commerce_club_renewals (
 parent_attempt uuid NOT NULL REFERENCES commerce_club_consents,
 due timestamptz NOT NULL, attempt_id uuid UNIQUE NOT NULL REFERENCES commerce_attempts,
 stage text NOT NULL CHECK(stage IN ('created','initializing','charging','closed')),
 PRIMARY KEY(parent_attempt,due)
);
CREATE TABLE commerce_club_reminders (
 order_id uuid PRIMARY KEY REFERENCES commerce_orders, expires_at timestamptz NOT NULL,
 sent boolean NOT NULL DEFAULT false
);
ALTER TABLE commerce_attempts ADD COLUMN terminal text;
