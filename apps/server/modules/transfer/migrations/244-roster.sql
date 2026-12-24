-- People of the groups on the day of the move. Identifiers stay here because
-- a person is recognised only when they open the new bot.
CREATE TABLE transfer_roster (
  bot text NOT NULL,
  telegram_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('eligible', 'excluded')),
  reason text,
  -- The issued right. A merge of cabinets moves the right itself.
  basis uuid,
  claimed_at timestamptz,
  PRIMARY KEY (bot, telegram_id),
  CHECK ((basis IS NULL) = (claimed_at IS NULL)),
  CHECK ((state = 'excluded') = (reason IS NOT NULL))
);
CREATE TABLE transfer_roster_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0,
  digest text,
  cutover timestamptz,
  applied_at timestamptz
);
INSERT INTO transfer_roster_state DEFAULT VALUES;
-- Visitors who may expect access that was not issued. Only the owner decides.
CREATE TABLE transfer_roster_review (
  bot text NOT NULL,
  telegram_id text NOT NULL,
  reason text NOT NULL,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bot, telegram_id)
);
