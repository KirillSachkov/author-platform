-- The first refusal keeps its date. A repeated one can follow a new consent, so its time counts too.
ALTER TABLE commerce_card_refusals ADD COLUMN repeated_at timestamptz;
-- The base records the repetition itself. The previous release skips an existing row, so after a
-- rollback it would tell the buyer that charges are stopped and go on with them. Refusals are
-- written one at a time under the exclusive lock (159,2).
CREATE FUNCTION commerce_refusal_repeated() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE commerce_card_refusals SET repeated_at=clock_timestamp() WHERE parent_attempt=NEW.parent_attempt;
 IF FOUND THEN RETURN NULL; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER commerce_refusal_repeated BEFORE INSERT ON commerce_card_refusals
 FOR EACH ROW EXECUTE FUNCTION commerce_refusal_repeated();
-- What the terms told the buyer about: these refusals, the last of them at this time. They stay
-- beside the snapshot, so the previous release still reads it.
ALTER TABLE commerce_club_presentations ADD COLUMN refusals uuid[], ADD COLUMN refused_at timestamptz;
-- The payment came when the agreed date of the next charge had already moved, so the renewal never
-- began. The buyer is told this reason and not that they have turned it off.
ALTER TABLE commerce_club_consents ADD COLUMN date_moved boolean NOT NULL DEFAULT false;

-- A refusal stops its own mandate for good and every other mandate of the same card, except one
-- whose buyer was shown this very refusal and then agreed to charges anew. A refusal unknown to
-- the buyer, made while the terms were open, or later, still applies. The old
-- RebillId is never allowed again: a new consent covers only the binding of its own payment.
-- If the bank has not named the refused card, any card of the account may be that card. An open
-- form then goes on without the charges at once, and the buyer sees that before paying. If it has,
-- the card of the open form is compared after the payment.
-- During a merge evaluate the same policy for the prospective owner
-- before either account or any of its stored mandates is moved.
CREATE OR REPLACE FUNCTION commerce_refused_at(candidate commerce_club_consents, other_account text DEFAULT NULL)
RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT min(r.refused_at) FROM commerce_card_refusals r
 JOIN commerce_club_consents previous USING(parent_attempt)
 WHERE previous.parent_attempt=candidate.parent_attempt OR
   (previous.terminal=candidate.terminal AND (
     previous.rebill_id=candidate.rebill_id OR
     ((previous.card_key=candidate.card_key OR
        ((previous.account_id=candidate.account_id OR previous.account_id=other_account)
          AND (previous.card_key IS NULL OR (candidate.card_key IS NULL AND candidate.rebill_id IS NOT NULL))))
       AND NOT EXISTS(SELECT FROM commerce_club_agreements a JOIN commerce_club_presentations p ON p.id=a.presentation_id
         WHERE a.attempt_id=candidate.parent_attempt
           AND r.parent_attempt=ANY(p.refusals) AND p.refused_at>=coalesce(r.repeated_at,r.refused_at)))))
$$;
