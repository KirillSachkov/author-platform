CREATE TABLE access_session_materials (
  event_id uuid, material_id uuid, course_id uuid, PRIMARY KEY(event_id,material_id)
);
CREATE INDEX session_material_audience ON access_session_materials(course_id);
CREATE TRIGGER news_session_material_change AFTER INSERT OR UPDATE OR DELETE ON access_session_materials
FOR EACH STATEMENT EXECUTE FUNCTION access_news_catalogue_changed();
