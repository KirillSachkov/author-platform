-- Both historical forms of 039 can already be in the migration ledger.
CREATE SEQUENCE IF NOT EXISTS community_observation_order;
ALTER TABLE community_membership_observations ADD COLUMN IF NOT EXISTS observation bigint;
ALTER TABLE community_membership_observations ALTER COLUMN observation SET DEFAULT nextval('community_observation_order');
UPDATE community_membership_observations SET observation=DEFAULT WHERE observation IS NULL;
ALTER TABLE community_membership_observations ALTER COLUMN observation SET NOT NULL;
ALTER TABLE community_join_requests ADD COLUMN released boolean NOT NULL DEFAULT false;
