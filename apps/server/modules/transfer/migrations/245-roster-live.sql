-- The course group has no other settings here. The list names it once.
ALTER TABLE transfer_roster_state ADD COLUMN course text[] NOT NULL DEFAULT '{}';
-- Found by the bot in a group rather than named in the list.
ALTER TABLE transfer_roster ADD COLUMN observed boolean NOT NULL DEFAULT false;
