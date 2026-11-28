ALTER TABLE identity.membership_reconciliation
 ADD COLUMN retry_after timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN completed_at timestamptz;
CREATE INDEX membership_reconciliation_due ON identity.membership_reconciliation(bot,retry_after) WHERE completed_at IS NULL;
