-- Pin the already assigned synthetic author on upgrade. Reusing the address
-- later must never transfer demo sign-in to a different account.
CREATE TABLE identity.legacy_demo_author (
  user_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE
);
INSERT INTO identity.legacy_demo_author(user_id)
SELECT user_id FROM identity.author JOIN identity."user" ON id=user_id
WHERE email='author@example.test' AND "emailVerified";
