-- One greeting per club purchase and the reminders to join the community after it.
-- Purchases issued before this migration have no row: nobody writes to their buyers.
-- 'sending' is committed before the provider call: a crash after it never repeats the message.
CREATE TABLE commerce_club_welcomes (
 order_id uuid PRIMARY KEY REFERENCES commerce_orders,
 -- The club was already open when this purchase was issued.
 renewed boolean NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','delivered','rejected','unknown','skipped')),
 attempts int NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),
 -- Telegram first failed to answer about the chats.
 waiting_since timestamptz,
 retry_after timestamptz NOT NULL DEFAULT now(),
 reminders int NOT NULL DEFAULT 0,
 -- Without a date there is nothing left to remind about.
 remind_after timestamptz
);
CREATE INDEX commerce_club_welcomes_due ON commerce_club_welcomes(retry_after) WHERE state='pending';
CREATE INDEX commerce_club_welcomes_reminders ON commerce_club_welcomes(remind_after) WHERE remind_after IS NOT NULL;
