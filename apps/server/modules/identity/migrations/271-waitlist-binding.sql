-- A place taken in the chat of the bot moves to the cabinet at the moment of the link.
-- Unlinking leaves it with the cabinet. Readers of the link hold telegram_link_key, so a
-- place never appears behind a link that is being made.
CREATE FUNCTION identity.bind_waitlist() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 PERFORM public.commerce_move_waitlist('bot:'||NEW.telegram_id,NEW.account_id);
 RETURN NULL;
END $$;
CREATE TRIGGER bind_waitlist AFTER INSERT OR UPDATE ON identity.telegram_link
 FOR EACH ROW EXECUTE FUNCTION identity.bind_waitlist();
