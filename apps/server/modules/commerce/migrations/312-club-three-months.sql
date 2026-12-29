-- The contract holds the list of terms on sale.
ALTER TABLE commerce_club_consents
 DROP CONSTRAINT commerce_club_consents_months_check,
 ADD CONSTRAINT commerce_club_consents_term CHECK (months>0);

-- Selling for three months starts only by the author's switch.
ALTER TABLE commerce_club_sales ADD COLUMN quarter boolean NOT NULL DEFAULT false;

-- commerce_tariff_available stays for the previous release: it refuses three months, and that
-- release could not read an offer for them. After a rollback it must not list or sell one.
CREATE FUNCTION commerce_term_on_sale(offer uuid, components jsonb)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(SELECT FROM commerce_retired_tariffs WHERE offer_id=offer)
    AND NOT EXISTS(SELECT FROM commerce_personal_links WHERE offer_id=offer)
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(components) p WHERE p->>'kind'='club'
        AND NOT coalesce((SELECT CASE p->'months' WHEN '1' THEN month WHEN '3' THEN quarter
          WHEN '6' THEN half_year WHEN '12' THEN year WHEN 'null' THEN lifetime ELSE false END
          FROM commerce_club_sales WHERE singleton),false)
    )
$$;
