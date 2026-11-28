CREATE SCHEMA identity;
CREATE TABLE identity."user" (
  id text PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false, image text,
  "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE TABLE identity.session (
  id text PRIMARY KEY, token text NOT NULL UNIQUE, "expiresAt" timestamptz NOT NULL,
  "userId" text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  "ipAddress" text, "userAgent" text, "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE INDEX session_user_id_idx ON identity.session ("userId");
CREATE TABLE identity.account (
  id text PRIMARY KEY, "accountId" text NOT NULL, "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE,
  "accessToken" text, "refreshToken" text, "idToken" text, password text, scope text,
  "accessTokenExpiresAt" timestamptz, "refreshTokenExpiresAt" timestamptz,
  "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE INDEX account_user_id_idx ON identity.account ("userId");
CREATE TABLE identity.verification (
  id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL,
  "expiresAt" timestamptz NOT NULL, "createdAt" timestamptz NOT NULL, "updatedAt" timestamptz NOT NULL
);
CREATE INDEX verification_identifier_idx ON identity.verification (identifier);
CREATE TABLE identity.author (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  user_id text NOT NULL REFERENCES identity."user"(id) ON DELETE CASCADE
);
CREATE TABLE identity.mail_window (
  address_key text PRIMARY KEY, started_at timestamptz NOT NULL, sent smallint NOT NULL
);
CREATE INDEX mail_window_start_idx ON identity.mail_window (started_at);
