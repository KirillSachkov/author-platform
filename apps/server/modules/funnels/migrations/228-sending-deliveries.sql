-- The bot looks for interrupted deliveries every second.
CREATE INDEX funnels_delivery_sending ON funnels.delivery(bot,claimed_at) WHERE state='sending';
