ALTER TABLE funnels.delivery
  ADD COLUMN dispatch_started boolean NOT NULL DEFAULT false,
  ADD COLUMN dispatch_outcome text
    CHECK (dispatch_outcome IN ('delivered', 'rejected', 'unknown', 'suppressed'));
