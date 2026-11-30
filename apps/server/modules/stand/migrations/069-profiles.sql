CREATE TABLE stand.profile_space (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
 prepared boolean NOT NULL DEFAULT false
);
INSERT INTO stand.profile_space DEFAULT VALUES;
