CREATE SEQUENCE community_observation_order;
CREATE TABLE community_membership_observations (
 account_id text NOT NULL, target uuid NOT NULL, contact uuid NOT NULL, observation bigint NOT NULL, member boolean NOT NULL, PRIMARY KEY(account_id,target,contact)
);
CREATE FUNCTION community_membership_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.member AND (TG_OP='INSERT' OR NOT OLD.member) THEN
   PERFORM activity.append('community.joined',gen_random_uuid()::text,jsonb_build_object('account',NEW.account_id,'community',NEW.target,'contact',NEW.contact));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER membership_event AFTER INSERT OR UPDATE ON community_membership_observations FOR EACH ROW EXECUTE FUNCTION community_membership_event();
