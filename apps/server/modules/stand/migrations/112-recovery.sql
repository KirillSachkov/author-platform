-- Last committed heartbeat captured by pg_dump, independent of the archive timestamp.
CREATE TABLE stand.recovery_mark (
    singleton boolean PRIMARY KEY CHECK (singleton),
    recorded_at timestamptz NOT NULL
);
