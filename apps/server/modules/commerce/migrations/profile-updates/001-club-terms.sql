-- Existing synthetic profiles predate editions and have no active author.
-- The supervised profile runtime supplies the same fixture as for a fresh run.
WITH fixture AS (
  SELECT current_setting('profile.catalogue')::jsonb->'clubTerms' AS doc
)
INSERT INTO commerce_club_editions(edition,document,author_id)
SELECT (doc->>'edition')::integer,doc,'verification-profile'
FROM fixture WHERE NOT EXISTS (SELECT FROM commerce_club_editions);
