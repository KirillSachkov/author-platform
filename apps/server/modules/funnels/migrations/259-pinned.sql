-- Home shows only pinned announcements. The author pins and unpins them.
ALTER TABLE funnels.announcement ADD COLUMN pinned boolean NOT NULL DEFAULT false;
-- What stands on Home today stays there. Sessions have their own block.
UPDATE funnels.announcement SET pinned=true
WHERE published AND coalesce(command->>'link','') NOT LIKE '/courses/live/%';
