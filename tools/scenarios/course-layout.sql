-- Run only against the task-owned light database. All seed rows commit together.
BEGIN;
SELECT pg_advisory_xact_lock(106, 1);
CREATE TEMP TABLE layout_material(n integer, title text, body jsonb);
CREATE FUNCTION pg_temp.fixture_id(n integer) RETURNS uuid LANGUAGE SQL IMMUTABLE AS
$$ SELECT ('00000106-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION pg_temp.lesson(n integer) RETURNS jsonb LANGUAGE SQL IMMUTABLE AS
$$ SELECT jsonb_build_object('id',pg_temp.fixture_id(n+100),'materialId',pg_temp.fixture_id(n)) $$;

SELECT EXISTS (SELECT FROM catalogue_programmes WHERE id=pg_temp.fixture_id(1)) AS prepared \gset
\if :prepared
\echo Программа уже подготовлена.
\else
INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
VALUES ('layout-buyer-106','Ученик практикума','layout-buyer@example.test',true,now(),now());

INSERT INTO layout_material VALUES
(11,'Как слушать пространство','{"kind":"text","style":"paragraph","text":"Закрой глаза и послушай комнату. Запиши три звука, которые слышишь вблизи, и ещё три издалека."}'),
(12,'Полевой дневник: как различить отражения и найти тихое место для записи голоса','{"kind":"text","style":"markdown","text":"## Первая запись\nЗапиши одну фразу у окна. Повтори её у стены, сохранив расстояние до микрофона.\n\n## Сравнение\nПослушай обе записи в наушниках. Где тише фон и лучше слышны окончания слов?"}'),
(13,'Схема расстановки','{"kind":"text","style":"paragraph","text":"Поставь микрофон между собой и мягкой поверхностью. Прослушай тестовую фразу."}'),
(14,'Проверка записи','{"kind":"interactive","text":"Какая из двух записей звучит яснее?","answer":"Сравни окончания слов и паузы между фразами."}'),
(15,'Дневник наблюдений','{"kind":"file","text":"Дневник наблюдений.txt","assetId":"00000106-0000-4000-8000-000000000099"}');

INSERT INTO materials_drafts(id,title,blocks)
SELECT pg_temp.fixture_id(n),title,jsonb_build_array(jsonb_build_object('id',pg_temp.fixture_id(n+200),'version',1,'body',body,'alternatives','[]'::jsonb)) FROM layout_material;
INSERT INTO materials_publications(id,title,blocks,version,open)
SELECT d.id,d.title,d.blocks,1,m.n=11 FROM layout_material m JOIN materials_drafts d ON d.id=pg_temp.fixture_id(m.n);

INSERT INTO catalogue_programmes(id,title,entries,published,cover)
SELECT pg_temp.fixture_id(n),title,outline,outline,cover FROM (VALUES
(1,'Практикум полевой записи','first',jsonb_build_array(
jsonb_build_object('id',pg_temp.fixture_id(31),'title','Наблюдение','lessons',jsonb_build_array(pg_temp.lesson(11),pg_temp.lesson(12))),
jsonb_build_object('id',pg_temp.fixture_id(32),'title','Запись','lessons',jsonb_build_array(pg_temp.lesson(13),pg_temp.lesson(14))))),
(2,'Дневник звукорежиссёра','sound',jsonb_build_array(pg_temp.lesson(15),pg_temp.lesson(13)))) c(n,title,cover,outline);

INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at) VALUES
(pg_temp.fixture_id(61),'layout-buyer-106','course',pg_temp.fixture_id(1),NULL),
(pg_temp.fixture_id(62),'layout-buyer-106','course',pg_temp.fixture_id(2),NULL),
(pg_temp.fixture_id(63),'layout-buyer-106','club','00000000-0000-4000-8000-000000000040',now()+interval '1 year');
INSERT INTO learning_lessons(account_id,material,completed,last_course)
VALUES ('layout-buyer-106',pg_temp.fixture_id(11),true,pg_temp.fixture_id(1));
INSERT INTO learning_course_visits(account_id,course,material)
VALUES ('layout-buyer-106',pg_temp.fixture_id(1),pg_temp.fixture_id(12));
INSERT INTO learning_bookmarks(account_id,material_id) VALUES ('layout-buyer-106',pg_temp.fixture_id(15));
INSERT INTO catalogue_club_categories SELECT pg_temp.fixture_id(n),'Звук' FROM layout_material;
INSERT INTO catalogue_club_guides(id,kind,draft,published)
SELECT pg_temp.fixture_id(41),'collection',guide,guide FROM (SELECT jsonb_build_object('title','Перед выходом на запись','sections',
jsonb_build_array(jsonb_build_object('title','Полевые материалы','steps',
jsonb_build_array(jsonb_build_object('kind','material','id',pg_temp.fixture_id(15)),jsonb_build_object('kind','material','id',pg_temp.fixture_id(11)))))) AS guide) g;
INSERT INTO funnels.live_session(id,course_id,title,scheduled_at,link)
VALUES (pg_temp.fixture_id(51),pg_temp.fixture_id(1),'Разбор полевых записей',now()+interval '3 days','https://meet.example.test/field');
INSERT INTO funnels.announcement(id,course_id,command,published)
VALUES (pg_temp.fixture_id(52),pg_temp.fixture_id(1),jsonb_build_object('title','Подготовь запись к разбору','text','Принеси два варианта одной фразы.','link','/courses/live/'||pg_temp.fixture_id(51)),true);
\endif
COMMIT;
