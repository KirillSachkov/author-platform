-- Home shows only pinned announcements. The author pins and unpins them. A pin is a row of
-- its own: news_needs_confirmation rejects any update of an announcement older than it.
CREATE TABLE funnels.pinned_announcement (
  id uuid PRIMARY KEY REFERENCES funnels.announcement(id) ON DELETE CASCADE
);
-- Home listed the six newest. They stay there. Sessions have their own block.
INSERT INTO funnels.pinned_announcement
SELECT id FROM funnels.announcement
WHERE published AND coalesce(command->>'link','') NOT LIKE '/courses/live/%'
ORDER BY created_at DESC LIMIT 6;
