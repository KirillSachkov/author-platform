-- Per-term availability never edits a catalog price or an ongoing consent.
CREATE TABLE commerce_club_sales (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision integer NOT NULL DEFAULT 0,
  month boolean NOT NULL DEFAULT true,
  half_year boolean NOT NULL DEFAULT true,
  year boolean NOT NULL DEFAULT true,
  lifetime boolean NOT NULL DEFAULT false,
  author_id text, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO commerce_club_sales DEFAULT VALUES;

CREATE FUNCTION commerce_tariff_available(offer uuid, components jsonb)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(SELECT FROM commerce_retired_tariffs WHERE offer_id=offer)
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(components) p WHERE p->>'kind'='club'
        AND NOT coalesce((SELECT CASE p->'months' WHEN '1' THEN month WHEN '6' THEN half_year
          WHEN '12' THEN year WHEN 'null' THEN lifetime ELSE false END
          FROM commerce_club_sales WHERE singleton),false)
    )
$$;
