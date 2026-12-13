ALTER TABLE delegation_connections
    ADD COLUMN connection_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid();
