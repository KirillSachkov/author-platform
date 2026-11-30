WITH fixture AS (SELECT current_setting('profile.catalogue')::jsonb AS data)
INSERT INTO access_material_grants(account_id,material_id)
SELECT data->'accounts'->>'recipient', (data->>'recipientLesson')::uuid FROM fixture;
