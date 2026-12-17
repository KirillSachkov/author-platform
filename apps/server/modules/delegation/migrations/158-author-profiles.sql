CREATE TABLE delegation_profiles (
    connection_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id text NOT NULL,
    installation uuid NOT NULL,
    environment text NOT NULL CHECK(environment IN ('test','live')),
    fingerprint text UNIQUE NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
    permissions text[] NOT NULL CHECK (cardinality(permissions)>0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    revoked_at timestamptz
);
CREATE INDEX delegation_profiles_for_owner ON delegation_profiles (account_id, installation, environment) WHERE revoked_at IS NULL;

-- Only the operation name, actor, connection, installation and outcome belong here.
CREATE TABLE delegation_history (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    account_id text NOT NULL,
    connection_id uuid NOT NULL,
    installation text NOT NULL,
    environment text NOT NULL CHECK(environment IN ('local','test','live')),
    tool text NOT NULL CHECK(tool ~ '^[a-z_]+$'),
    action text NOT NULL CHECK(action ~ '^[a-zA-Z_.]+$'),
    status int NOT NULL CHECK(status BETWEEN 100 AND 599)
);
CREATE INDEX delegation_history_for_owner ON delegation_history (account_id,installation,environment,recorded_at DESC);
