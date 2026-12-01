-- New guides follow the ones readers already see, in the order the author creates them.
ALTER TABLE catalogue_club_guides ADD COLUMN position bigint;
UPDATE catalogue_club_guides g SET position=o.n
FROM (SELECT id,row_number() OVER (ORDER BY id) AS n FROM catalogue_club_guides) o WHERE o.id=g.id;
CREATE SEQUENCE catalogue_club_guides_position OWNED BY catalogue_club_guides.position;
SELECT setval('catalogue_club_guides_position',(SELECT count(*)+1 FROM catalogue_club_guides),false);
ALTER TABLE catalogue_club_guides ALTER COLUMN position SET DEFAULT nextval('catalogue_club_guides_position'),
  ALTER COLUMN position SET NOT NULL;
