-- Groups whose joins the bot remembers, and the moment it began. Without a
-- record from before the day of the move nobody can be recognised in a group.
CREATE TABLE transfer_roster_groups (
  bot text NOT NULL,
  chat text NOT NULL,
  since timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bot, chat)
);
CREATE TABLE transfer_roster_joins (
  bot text NOT NULL,
  chat text NOT NULL,
  telegram_id text NOT NULL,
  joined_at timestamptz NOT NULL,
  PRIMARY KEY (bot, chat, telegram_id)
);
-- The groups that proved a place found by the bot. NULL means the owner's list.
ALTER TABLE transfer_roster ADD COLUMN proof text[];
