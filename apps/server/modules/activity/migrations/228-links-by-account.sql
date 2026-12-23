-- The files a reader received from the bot are found through the links of the account.
-- Without these a page read all links and all deliveries of the whole journal.
CREATE INDEX activity_links_by_account ON activity.event ((objects->>'account'))
 WHERE kind IN ('account.linked','account.link_observed','account.unlinked');
CREATE INDEX activity_links_by_contact ON activity.event ((objects->>'contact'),cursor)
 WHERE kind IN ('account.linked','account.link_observed','account.unlinked');
CREATE INDEX activity_deliveries_by_contact ON activity.event ((objects->>'contact'))
 WHERE kind='delivery.delivered';
