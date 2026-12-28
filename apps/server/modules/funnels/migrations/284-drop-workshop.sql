-- The previous release removed the code of the open workshop, so nothing reads these.
DROP FUNCTION funnels.bind_workshop(text,text,text);
DROP VIEW funnels.workshop_due;
DROP TABLE funnels.workshop_ticket, funnels.workshop_notice, funnels.workshop_registration,
 funnels.workshop_waitlist, funnels.workshop;
DROP FUNCTION funnels.mark_workshop_move();
DROP FUNCTION funnels.workshop_event(text,text,text,jsonb);
