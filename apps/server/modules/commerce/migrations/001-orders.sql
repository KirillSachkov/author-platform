CREATE TABLE commerce_offers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, amount integer NOT NULL CHECK(amount>0),
 currency text NOT NULL DEFAULT 'RUB' CHECK(currency='RUB'), parts jsonb NOT NULL
);
CREATE TABLE commerce_orders (
 id uuid PRIMARY KEY, account_id text NOT NULL, email text NOT NULL, offer_id uuid NOT NULL,
 title text NOT NULL, amount integer NOT NULL, currency text NOT NULL, parts jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE commerce_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES commerce_orders,
 connection text NOT NULL, method text NOT NULL, external_id text, status text NOT NULL DEFAULT 'unknown',
 created_at timestamptz NOT NULL DEFAULT now(), payment_url text, checked_at timestamptz NOT NULL DEFAULT now(), UNIQUE(connection,external_id)
);
CREATE TABLE commerce_payments (
 connection text NOT NULL, external_id text NOT NULL, attempt_id uuid NOT NULL REFERENCES commerce_attempts,
 amount integer NOT NULL, confirmed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(connection,external_id)
);
CREATE TABLE commerce_purchases (
 order_id uuid PRIMARY KEY REFERENCES commerce_orders, paid_at timestamptz NOT NULL DEFAULT now(),
 issued boolean NOT NULL DEFAULT false, mail_state text NOT NULL DEFAULT 'pending', mail_after timestamptz NOT NULL DEFAULT now()
);
