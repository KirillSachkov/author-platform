-- The name and @username a person shows in Telegram. The author sees them in the list of
-- people. A row without a name means that Telegram did not find this chat for the bot.
CREATE TABLE funnels.profile (
  bot text NOT NULL,
  id text NOT NULL,
  first_name text,
  last_name text,
  username text,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (bot, id)
);
