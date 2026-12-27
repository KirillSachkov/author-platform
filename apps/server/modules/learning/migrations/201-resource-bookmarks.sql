CREATE TABLE learning_resource_bookmarks (
 account_id text NOT NULL,
 resource_id uuid NOT NULL,
 PRIMARY KEY (account_id, resource_id)
);
