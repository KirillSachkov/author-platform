-- The bot names the browser that asks for access. The holder of the chat can then refuse a
-- stranger, or close the access they gave by mistake.
ALTER TABLE identity.telegram_attempt ADD COLUMN device text;
