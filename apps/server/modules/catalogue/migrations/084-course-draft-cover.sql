ALTER TABLE catalogue_programmes ADD COLUMN draft_cover text
 CHECK (draft_cover IN ('first','sound','light','free'));
