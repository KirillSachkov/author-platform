-- A late confirmation may follow a definitive decline. Preserve the contact
-- used by that particular bank form, including when two forms are paid.
ALTER TABLE commerce_attempts ADD COLUMN receipt_contact text;
UPDATE commerce_attempts a SET receipt_contact=o.receipt_contact
FROM commerce_orders o WHERE o.id=a.order_id AND o.receipt_contact IS NOT NULL;
-- For pre-contact orders, the immutable email snapshot remains authoritative.
