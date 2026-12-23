-- Codes sent to one address within the last hour. The minute window alone allowed thousands
-- of letters a day, and three guesses at every one of them.
CREATE TABLE identity.mail_delivery (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  address_key text NOT NULL,
  delivered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mail_delivery_address_idx ON identity.mail_delivery (address_key);
CREATE INDEX mail_delivery_time_idx ON identity.mail_delivery (delivered_at);
