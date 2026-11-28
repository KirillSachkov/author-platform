CREATE FUNCTION identity.telegram_link_key(bot text, telegram_id text)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT hashtextextended(jsonb_build_array(bot, telegram_id)::text, 3901)
$$;

CREATE FUNCTION identity.lock_telegram_link_change()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous_key bigint;
  next_key bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    previous_key := identity.telegram_link_key(OLD.bot, OLD.telegram_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    next_key := identity.telegram_link_key(NEW.bot, NEW.telegram_id);
  END IF;

  -- Replacement acquires both contacts in a stable order.
  PERFORM pg_advisory_xact_lock(least(previous_key, next_key));
  IF previous_key <> next_key THEN
    PERFORM pg_advisory_xact_lock(greatest(previous_key, next_key));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER telegram_link_dispatch_order
BEFORE INSERT OR UPDATE OR DELETE ON identity.telegram_link
FOR EACH ROW EXECUTE FUNCTION identity.lock_telegram_link_change();
