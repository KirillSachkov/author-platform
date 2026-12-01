// Publishes the prototype's synthetic catalogue through ordinary product operations.
// Deterministic titles and order make an application screen comparable with its design.
import { randomUUID } from "node:crypto";

export const courses = [
  {
    key: "first",
    title: "Первый выпуск",
    entries: [
      "Как устроен курс",
      {
        title: "Подготовка",
        lessons: ["Идея и формат", "Кто твой слушатель", "План выпуска"],
      },
      "Шаблоны для записи",
      {
        title: "Запись",
        lessons: ["Сценарий без бумажки", "Первый дубль", "Звук за 10 минут"],
      },
      {
        title: "Монтаж",
        lessons: ["Монтаж за час", "Музыка и паузы", "Обложка и описание"],
      },
      {
        title: "Публикация",
        lessons: ["Публикация", "Первые слушатели", "Что дальше"],
      },
      { optional: "Чек-лист перед публикацией" },
    ],
  },
  {
    key: "sound",
    title: "Работа со звуком",
    entries: [
      "Что слышит слушатель",
      "Чистый голос без студии",
      "Микрофон: выбор и постановка",
      "Комната перед записью",
      "Комната и эхо",
      "Шумы и как их убрать",
      "Громкость и уровни",
      "Голос и музыка",
      "Экспорт и проверка",
      { optional: "Пресеты для голоса" },
    ],
  },
  {
    key: "light",
    title: "Свет и кадр",
    entries: [
      "Свет из окна",
      "Один источник света",
      "Фон и глубина",
      "Схемы расстановки света",
      "Кадр и ракурс",
      "Камера телефона",
      "Проверка перед записью",
    ],
  },
  {
    key: "free",
    title: "Старт за вечер",
    entries: [
      "Что понадобится",
      "Тихое место",
      "Первая запись",
      "Отправить другу",
    ],
  },
];
export const videos = new Set([
  "Идея и формат",
  "План выпуска",
  "Сценарий без бумажки",
  "Первый дубль",
  "Монтаж за час",
  "Музыка и паузы",
  "Публикация",
  "Первые слушатели",
  "Что слышит слушатель",
  "Чистый голос без студии",
  "Микрофон: выбор и постановка",
  "Шумы и как их убрать",
  "Громкость и уровни",
  "Голос и музыка",
  "Свет из окна",
  "Один источник света",
  "Кадр и ракурс",
  "Камера телефона",
  "Тихое место",
  "Первая запись",
  "Разбор первых выпусков участников",
  "Запись в машине: работает ли это",
  "Эфир: вопросы о монтаже",
]);
export const bodies = {
  "Первый дубль":
    "Первый дубль не обязан быть хорошим — он нужен, чтобы услышать себя со стороны. Запиши пять минут без остановки, послушай через день и отметь три места, где хочется перебить самого себя.",
  "Чистый голос без студии":
    "Голос звучит чище, если убрать отражения в комнате, а не менять микрофон. В уроке — три способа подготовить комнату за десять минут и проверка записи на слух.",
};
export const standalone = [
  {
    key: "howclub",
    title: "Как устроен клуб",
    topic: "Подготовка",
    text: "Что внутри клуба, где искать материалы, как задавать вопросы и когда проходят эфиры. Начни отсюда, если ты только вступил.",
    date: "2026-11-01",
    club: true,
  },
  {
    key: "publish",
    title: "Где публиковать подкаст",
    topic: "Публикация",
    text: "Площадки отличаются не только аудиторией: где-то важна обложка, где-то описание и главы. Разбираем, с чего начать и что можно отложить.",
    date: "2026-11-06",
    open: true,
  },
  {
    key: "car",
    title: "Запись в машине: работает ли это",
    topic: "Звук",
    text: "Сравниваем запись в машине, в комнате и в шкафу с одеждой на одном микрофоне.",
    date: "2026-11-10",
    open: true,
  },
  {
    key: "guide",
    title: "Как выбрать микрофон",
    topic: "Звук",
    text: "Три типа микрофонов, что слушать в образцах записи и когда покупка вообще не нужна. Начнём с того, что чаще всего портит голос в записи, — и это почти никогда не сам микрофон.",
    date: "2026-11-18",
    open: true,
  },
  {
    key: "review",
    title: "Разбор первых выпусков участников",
    topic: "Подготовка",
    text: "Разбор шести выпусков участников клуба: звук, структура и первые минуты эпизода.",
    date: "2026-11-20",
    club: true,
  },
  {
    key: "plan",
    title: "План записи",
    topic: "Подготовка",
    file: "План записи.pdf",
    text: "Тема выпуска, вопросы гостю, хронометраж и чек-лист перед записью.",
    date: "2026-11-24",
    open: true,
  },
  {
    key: "montage",
    title: "Эфир: вопросы о монтаже",
    topic: "Монтаж",
    text: "Ответы на вопросы участников: склейки, паузы, музыка под голосом.",
    date: "2026-11-27",
    club: true,
  },
  {
    key: "noise",
    title: "Шумодав в браузере",
    topic: "Звук",
    text: "Бесплатный, работает с любым микрофоном. Проверил на трёх записях — что вышло и где он начинает портить голос.",
    date: "2026-11-28",
    club: true,
  },
];
export const collections = [
  {
    title: "Микрофоны: что выбрать",
    items: [
      ["guide", "Начни отсюда: три типа микрофонов и когда покупка не нужна"],
      [
        "Микрофон: выбор и постановка",
        "Как поставить микрофон — урок из курса",
      ],
      ["noise", "Если шумит — сначала это, а не новый микрофон"],
      ["car", "Эксперимент: запись в машине против комнаты"],
      ["Комната перед записью", "Чек-лист комнаты перед каждой записью"],
    ],
  },
  {
    title: "С чего начать новичку",
    items: [
      ["howclub", "Сначала — как здесь всё устроено"],
      ["plan", "Шаблон, по которому удобно готовиться"],
      ["Первая запись", "Первая запись за вечер, без оборудования"],
      ["guide", "Если решил покупать микрофон"],
      ["review", "Как звучат первые выпуски других участников"],
    ],
  },
  {
    title: "Монтаж без боли",
    items: [
      ["Монтаж за час", "Базовый монтаж за час"],
      ["montage", "Ответы на частые вопросы из эфира"],
      ["Музыка и паузы", "Музыка и паузы"],
    ],
  },
];

// `call` posts JSON as the author; `sql` runs a statement in the synthetic database.
export async function seed({ call, sql, project }) {
  const ids = {};
  const command = (action, fields = {}) =>
    call("courses", { action, ...fields });
  async function material(title, { text, file, video, open = true }) {
    const { draft } = {
      draft: await call("materials", { action: "create", title }),
    };
    const id = draft.id ?? draft.materialId;
    if (video)
      await call("materials", {
        action: "append",
        materialId: id,
        body: { kind: "video", text: title },
      });
    if (file) {
      const { assetId } = await call("materials", {
        action: "upload",
        materialId: id,
        mime: "application/octet-stream",
        data: Buffer.from(title).toString("base64"),
      });
      await call("materials", {
        action: "append",
        materialId: id,
        body: { kind: "file", text: file, assetId },
      });
    }
    if (text)
      await call("materials", {
        action: "append",
        materialId: id,
        body: { kind: "text", text, style: "paragraph" },
      });
    if (video)
      await sql(`INSERT INTO materials_video_uploads(id,material,block,project,filename,bytes,fingerprint,state,external,embed,init_sent,duration_seconds)
      SELECT gen_random_uuid(),id,(b->>'id')::uuid,'${project}','${title}.mp4',1,repeat('a',64),'ready',gen_random_uuid(),'https://kinescope.io/embed/'||gen_random_uuid(),true,${video === true ? 600 : video}
      FROM materials_drafts, jsonb_array_elements(blocks) b WHERE id='${id}' AND b->'body'->>'kind'='video'`);
    const view = await call("materials", { action: "read", materialId: id });
    await command("publishLessons", {
      lessons: [
        {
          materialId: id,
          version: view.publication.version,
          visibility: { open, expectedGeneration: 0 },
        },
      ],
    });
    ids[title] = id;
    return id;
  }
  ids.courses = {};
  for (const course of courses) {
    const row = await command("create", { title: course.title });
    const place = async (entry) => {
      const title = typeof entry === "string" ? entry : entry.optional;
      const id =
        ids[title] ??
        (await material(title, {
          text:
            bodies[title] ??
            "Первые строки текста — чтобы было понятно, о чём материал.",
          video: videos.has(title) ? 600 : 0,
          open: videos.has(title) || course.key === "free",
        }));
      return {
        id: randomUUID(),
        materialId: id,
        ...(entry.optional ? { optional: true } : {}),
      };
    };
    const entries = [];
    for (const entry of course.entries) {
      if (entry.lessons) {
        const lessons = [];
        for (const lesson of entry.lessons) lessons.push(await place(lesson));
        entries.push({ id: randomUUID(), title: entry.title, lessons });
      } else entries.push(await place(entry));
    }
    const saved = await command("save", {
      courseId: row.id,
      version: row.version,
      entries,
    });
    const covered = await command("cover", {
      courseId: row.id,
      version: saved.version,
      cover: course.key,
    });
    await command("publishProgramme", {
      courseId: row.id,
      version: covered.version,
    });
    ids.courses[course.key] = row.id;
  }
  for (const item of standalone) {
    const id = await material(item.title, {
      text: item.text,
      file: item.file,
      video: videos.has(item.title) ? 3490 : 0,
      open: Boolean(item.open) || videos.has(item.title),
    });
    ids[item.key] = id;
    await sql(
      `UPDATE materials_publications SET published_at='${item.date}T12:00:00+03' WHERE id='${id}'`,
    );
    if (item.club)
      await call("courses/club", { action: "include", kind: "material", id });
    await call("courses/club/guides", {
      action: "categorize",
      ids: [id],
      category: item.topic,
    });
  }
  for (const key of ["sound", "light", "free"])
    await call("courses/club", {
      action: "include",
      kind: "course",
      id: ids.courses[key],
    });
  ids.collections = [];
  const guide = async (kind, title, sections, scope) => {
    const row = await call("courses/club/guides", {
      action: "create",
      kind,
      title,
      scope: scope ?? null,
    });
    const saved = await call("courses/club/guides", {
      action: "save",
      id: row.id,
      version: row.version,
      draft: { title, sections },
    });
    await call("courses/club/guides", {
      action: "publish",
      id: row.id,
      version: saved.version,
    });
    return row.id;
  };
  for (const c of collections)
    ids.collections.push(
      await guide("collection", c.title, [
        {
          title: c.title,
          steps: c.items.map(([key, note]) => ({
            kind: "material",
            id: ids[key],
            note,
          })),
        },
      ]),
    );
  const [mics, start] = ids.collections;
  await guide("navigation", "Навигация", [
    {
      title: "Как устроен клуб",
      steps: [{ kind: "material", id: ids.howclub }],
    },
    {
      title: "Путь: курсы по порядку",
      steps: ["free", "first", "sound", "light"].map((k) => ({
        kind: "course",
        id: ids.courses[k],
      })),
    },
    {
      title: "Самое важное",
      steps: [
        { kind: "collection", id: start },
        { kind: "collection", id: mics },
        { kind: "material", id: ids.review },
      ],
    },
  ]);
  const at = (date, hour) => `${date}T${hour}:00:00+03:00`;
  const live = async (title, when, audience) => {
    const id = randomUUID();
    await command("live", {
      command: {
        action: "schedule",
        id,
        audience,
        title,
        at: when,
        link: "https://meet.example.test/room",
      },
    });
    return id;
  };
  ids.lives = [
    await live("Разбор выпусков участников", at("2026-12-04", 19), {
      club: true,
    }),
    await live("Созвон группы курса", at("2026-12-05", 18), {
      courseId: ids.courses.first,
    }),
    await live("Звук: ответы на вопросы", at("2026-12-11", 19), { club: true }),
  ];
  const announce = (title, text, link, audience) =>
    command("announce", {
      operationId: randomUUID(),
      audience,
      title,
      text,
      ...(link ? { link } : {}),
      publish: true,
      notify: false,
    });
  await announce(
    "Свет и кадр",
    "В курсе про свет новый урок.",
    `/courses/${ids.courses.light}/lessons/${ids["Свет из окна"]}`,
    { club: true },
  );
  await announce(
    "Разбор выпусков участников",
    "В четверг разбираю ваши выпуски.",
    "/courses/live",
    { club: true },
  );
  await announce(
    "Как выбрать микрофон",
    "Собрал всё о микрофонах в одну подборку.",
    `/club/collections/${mics}`,
    { club: true },
  );
  return ids;
}
