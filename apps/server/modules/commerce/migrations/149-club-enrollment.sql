-- One clock and one schedule for every club offer. Sales additionally require
-- explicit permission from the installation, outside the author's controls.
CREATE TABLE commerce_club_enrollment (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
 mode text NOT NULL CHECK (mode IN ('closed','waitlist','open')),
 schedule jsonb,
 author_id text,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO commerce_club_enrollment(mode) VALUES ('open');

-- Signing up neither grants access nor opts a buyer into a mailing list.
CREATE TABLE commerce_club_waitlist (
 account_id text PRIMARY KEY,
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
