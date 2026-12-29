-- A personal link is an offer known only to those who have its address. It lives apart from
-- commerce_offers, so no list, setting or retirement of ordinary offers ever meets it.
-- What is sold, for how much and to how many never changes after creation.
CREATE TABLE commerce_personal_links (
 -- The address. Random, and never derived from the command.
 offer_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 -- The author's command and its number, only for a safe repeat.
 request_id uuid NOT NULL UNIQUE,
 command jsonb NOT NULL,
 title text NOT NULL,
 amount integer NOT NULL CHECK (amount>0),
 currency text NOT NULL DEFAULT 'RUB' CHECK (currency='RUB'),
 parts jsonb NOT NULL,
 -- The conditions of a course purchase. The club has its own editions.
 purchase_terms jsonb,
 -- NULL sells without a limit.
 purchase_limit integer CHECK (purchase_limit>0),
 expires_at timestamptz,
 -- NULL sells to whoever has the address.
 recipient_kind text CHECK (recipient_kind IN ('email','telegram')),
 recipient text,
 note text,
 author_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 disabled_at timestamptz,
 CHECK ((recipient_kind IS NULL)=(recipient IS NULL))
);
-- The places of a link are counted by its orders.
CREATE INDEX commerce_orders_by_offer ON commerce_orders(offer_id);

-- The previous release asks this function about every unpaid order. It knows nothing about the
-- limits of a link, so after a rollback it must not take a payment by one.
CREATE OR REPLACE FUNCTION commerce_tariff_available(offer uuid, components jsonb)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS(SELECT FROM commerce_retired_tariffs WHERE offer_id=offer)
    AND NOT EXISTS(SELECT FROM commerce_personal_links WHERE offer_id=offer)
    AND NOT EXISTS (
      SELECT FROM jsonb_array_elements(components) p WHERE p->>'kind'='club'
        AND NOT coalesce((SELECT CASE p->'months' WHEN '1' THEN month WHEN '6' THEN half_year
          WHEN '12' THEN year WHEN 'null' THEN lifetime ELSE false END
          FROM commerce_club_sales WHERE singleton),false)
    )
$$;
