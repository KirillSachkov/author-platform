-- The open workshop is gone. Its registrations no longer follow a link of Telegram.
DROP TRIGGER bind_workshop ON identity.telegram_link;
DROP FUNCTION identity.bind_workshop();
