CREATE TABLE learning_bookmarks (
  account_id text NOT NULL,
  material_id uuid NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(account_id,material_id)
);
