-- Earlier servers keep reading and writing strict v1 editions. What a delivery
-- contains and its digest never depend on this column.
ALTER TABLE catalogue_library_editions ADD COLUMN showcase jsonb;
