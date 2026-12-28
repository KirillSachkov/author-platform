-- Everyone who started the bot may be written to until they send /stop or block it.
-- subscribed_at stays the record of an explicit consent. No row gets one here.
ALTER TABLE funnels.contact ADD COLUMN blocked_at timestamptz;
