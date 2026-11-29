CREATE TABLE stand.scenario_run (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid UNIQUE NOT NULL,
  owner_id text NOT NULL,
  situation text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('creating', 'active', 'cleaning'))
);
