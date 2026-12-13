CREATE TABLE funnels.workshop_ticket (
    digest text PRIMARY KEY,
    bot text NOT NULL,
    contact_id text NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (bot,contact_id) REFERENCES funnels.contact(bot,id)
);
CREATE INDEX workshop_ticket_expiry ON funnels.workshop_ticket(expires_at);
