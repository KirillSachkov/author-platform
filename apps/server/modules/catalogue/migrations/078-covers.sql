ALTER TABLE catalogue_programmes ADD COLUMN cover text NOT NULL DEFAULT 'first'
 CHECK (cover IN ('first','sound','light','free'));
-- Existing programmes take the illustrations of the design in their catalogue order.
UPDATE catalogue_programmes p SET cover=(ARRAY['first','sound','light','free'])[1+(o.n-1)%4]
FROM (SELECT id,row_number() OVER (ORDER BY title,id) AS n FROM catalogue_programmes) o WHERE o.id=p.id;
