CREATE VIEW funnels.recovery_queue(kind,id,state) AS
SELECT 'delivery',id,state FROM funnels.delivery WHERE state IN ('pending','sending','unknown');
