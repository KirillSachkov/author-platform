CREATE TABLE access_club_selection (
 kind text NOT NULL CHECK(kind IN ('course','material')), target_id uuid NOT NULL,
 archived_at timestamptz, PRIMARY KEY(kind,target_id)
);
CREATE TABLE access_club_periods (
 purchase_id uuid PRIMARY KEY, account_id text NOT NULL, paid_at timestamptz NOT NULL,
 months integer NOT NULL CHECK(months IN (6,12))
);
CREATE INDEX access_club_periods_account ON access_club_periods(account_id,paid_at,purchase_id);
