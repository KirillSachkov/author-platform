CREATE SCHEMA funnels;

CREATE TABLE funnels.draft (
    slug text PRIMARY KEY,
    revision integer NOT NULL CHECK (revision > 0),
    content jsonb NOT NULL
);

CREATE TABLE funnels.version (
    id uuid PRIMARY KEY,
    slug text NOT NULL REFERENCES funnels.draft(slug),
    revision integer NOT NULL,
    content jsonb NOT NULL,
    stopped_at timestamptz,
    UNIQUE (slug, revision)
);

CREATE TABLE funnels.source (
    tag text PRIMARY KEY,
    version_id uuid NOT NULL REFERENCES funnels.version(id)
);

CREATE TABLE funnels.contact (
    id text PRIMARY KEY,
    unsubscribed_at timestamptz
);

CREATE TABLE funnels.event (
    update_id bigint PRIMARY KEY,
    contact_id text NOT NULL REFERENCES funnels.contact(id),
    action text NOT NULL CHECK (action IN ('entry', 'unsubscribe', 'choose')),
    source_tag text REFERENCES funnels.source(tag),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE funnels.operation (
    id uuid PRIMARY KEY,
    action text NOT NULL CHECK (action IN ('test', 'broadcast')),
    request jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE funnels.participation (
    id uuid PRIMARY KEY,
    contact_id text NOT NULL REFERENCES funnels.contact(id),
    source_tag text REFERENCES funnels.source(tag),
    version_id uuid REFERENCES funnels.version(id),
    operation_id uuid UNIQUE REFERENCES funnels.operation(id),
    content jsonb NOT NULL,
    awaiting_choice uuid,
    CHECK ((version_id IS NOT NULL AND source_tag IS NOT NULL AND operation_id IS NULL)
           OR (version_id IS NULL AND source_tag IS NULL AND operation_id IS NOT NULL)),
    UNIQUE (contact_id, version_id)
);

CREATE TABLE funnels.delivery (
    id uuid PRIMARY KEY,
    contact_id text NOT NULL REFERENCES funnels.contact(id),
    participation_id uuid REFERENCES funnels.participation(id),
    operation_id uuid REFERENCES funnels.operation(id),
    step_id text,
    kind text NOT NULL CHECK (kind IN ('material', 'step', 'broadcast', 'service')),
    body jsonb NOT NULL,
    due_at timestamptz NOT NULL,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'sending', 'delivered', 'rejected', 'suppressed', 'unknown')),
    claimed_at timestamptz,
    settled_at timestamptz,
    UNIQUE (participation_id, step_id)
);
CREATE INDEX funnels_delivery_due ON funnels.delivery (due_at, id) WHERE state = 'pending';
CREATE INDEX funnels_delivery_contact ON funnels.delivery (contact_id) WHERE state = 'pending';
CREATE INDEX funnels_delivery_operation ON funnels.delivery (operation_id);
CREATE INDEX funnels_event_contact ON funnels.event (contact_id, occurred_at);
