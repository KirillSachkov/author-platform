-- Existing offers remain on sale. A course switch covers every offer containing it.
CREATE TABLE commerce_course_sales (
 course_id uuid PRIMARY KEY,
 selling boolean NOT NULL
);
CREATE FUNCTION commerce_selling(parts jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT EXISTS (
   SELECT FROM jsonb_array_elements(parts) part JOIN commerce_course_sales s
     ON lower(part->>'id')=s.course_id::text
   WHERE part->>'kind'='course' AND NOT s.selling
 )
$$;

CREATE TABLE commerce_member_sales (
 offer_id uuid PRIMARY KEY REFERENCES commerce_offers
);
