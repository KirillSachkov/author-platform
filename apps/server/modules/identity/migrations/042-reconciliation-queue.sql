CREATE VIEW identity.recovery_queue(kind,id,state) AS
SELECT 'contact-mail',change_id,CASE WHEN retry_after <= now() THEN 'due' ELSE 'scheduled' END
FROM identity.contact_notification;
