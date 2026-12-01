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
export const attachments = {
  "Шаблоны для записи": ["Сценарий выпуска.docx", "План записи.pdf"],
  "Первый дубль": ["Список проверки звука.pdf"],
  "Монтаж за час": ["Проект монтажа.zip"],
  "Чек-лист перед публикацией": ["Перед публикацией.pdf"],
  "Чистый голос без студии": ["Схема: где поставить микрофон.pdf"],
  "Комната перед записью": ["Комната перед записью.pdf"],
  "Пресеты для голоса": ["Пресеты голоса.zip"],
  "Схемы расстановки света": ["Схемы света.pdf"],
};
export const groups = {
  course: "00000000-0000-4000-8000-000000000039",
  club: "00000000-0000-4000-8000-000000000040",
};
export const communityTargets = [
  {
    id: groups.course,
    chat: "-1003801",
    title: "Группа «Первый выпуск»",
    kind: "group",
    scope: "course",
  },
  {
    id: groups.club,
    chat: "-1003802",
    title: "Клубный чат",
    kind: "group",
    scope: "club",
  },
];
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
    recent: 2,
    club: true,
  },
  {
    key: "noise",
    title: "Шумодав в браузере",
    topic: "Звук",
    text: "Бесплатный, работает с любым микрофоном. Проверил на трёх записях — что вышло и где он начинает портить голос.",
    date: "2026-11-28",
    recent: 1,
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

// `call` posts JSON as the author; `sql` applies a named statement of tests/design_fixture.py.
export async function seed({ call, sql, project }) {
  const ids = {};
  const command = (action, fields = {}) =>
    call("courses", { action, ...fields });
  async function material(
    title,
    { text, file, video, files = [], open = true },
  ) {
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
    const attach = async (name) => {
      const { assetId } = await call("materials", {
        action: "upload",
        materialId: id,
        mime: "application/octet-stream",
        data: Buffer.from(title + name).toString("base64"),
      });
      await call("materials", {
        action: "append",
        materialId: id,
        body: { kind: "file", text: name, assetId },
      });
    };
    if (file) await attach(file);
    if (text)
      await call("materials", {
        action: "append",
        materialId: id,
        body: { kind: "text", text, style: "paragraph" },
      });
    for (const name of files) await attach(name);
    if (video)
      await sql("ready-video", {
        id,
        project,
        seconds: video === true ? 600 : video,
      });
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
          files: attachments[title],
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
  // Course lessons precede the standalone feed, in their programme order.
  let minute = 0;
  for (const title of courses.flatMap((c) =>
    c.entries.flatMap((e) => (e.lessons ? e.lessons : [e.optional ?? e])),
  ))
    await sql("published-at", {
      id: ids[title],
      at: new Date(
        Date.parse("2026-10-01T12:00:00+03:00") - 60000 * minute++,
      ).toISOString(),
    });
  for (const item of standalone) {
    const id = await material(item.title, {
      text: item.text,
      file: item.file,
      video: videos.has(item.title) ? 3490 : 0,
      open: Boolean(item.open) || videos.has(item.title),
    });
    ids[item.key] = id;
    await sql("published-at", {
      id,
      at: item.recent
        ? new Date(Date.now() - item.recent * 86400000).toISOString()
        : item.date + "T12:00:00+03",
    });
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
    await live("Разбор выпусков участников", at("2031-12-04", 19), {
      club: true,
    }),
    await live("Созвон группы курса", at("2031-12-05", 18), {
      courseId: ids.courses.first,
    }),
    await live("Звук: ответы на вопросы", at("2031-12-11", 19), { club: true }),
  ];
  // The product does not start a session in the past: only its date is moved afterwards.
  for (const [title, date, recording] of [
    ["Вопросы о монтаже", "2026-11-27", ids.montage],
    ["Разбор первых выпусков", "2026-11-20", ids.review],
  ]) {
    const id = await live(title, at("2031-12-30", 19), { club: true });
    await command("live", {
      command: { action: "start", id, version: 1, notify: false },
    });
    await command("live", {
      command: { action: "record", id, version: 2, materials: [recording] },
    });
    await sql("live-at", { id, at: date + "T19:00:00+03" });
  }
  await guide(
    "navigation",
    "Навигация по курсу",
    [
      {
        title: "Как устроен курс",
        steps: [{ kind: "material", id: ids["Что слышит слушатель"] }],
      },
    ],
    ids.courses.sound,
  );
  await guide(
    "navigation",
    "Навигация по курсу",
    [
      {
        title: "Как устроен курс",
        steps: [{ kind: "material", id: ids["Как устроен курс"] }],
      },
      {
        title: "Главное в курсе",
        steps: ["Шаблоны для записи", "Чек-лист перед публикацией"].map(
          (t) => ({ kind: "material", id: ids[t] }),
        ),
      },
    ],
    ids.courses.first,
  );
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
    "Созвон группы курса",
    "В пятницу созвон: разбираем задания к урокам 7–8.",
    `/courses/live/${ids.lives[1]}`,
    { courseId: ids.courses.first },
  );
  await announce(
    "Задание к уроку 8",
    "Опубликуй выпуск и пришли ссылку в группу — разберём в пятницу.",
    "",
    { courseId: ids.courses.first },
  );
  await announce(
    "Свет и кадр",
    "В курсе про свет новый урок.",
    `/courses/${ids.courses.light}/lessons/${ids["Свет из окна"]}`,
    { club: true },
  );
  await announce(
    "Разбор выпусков участников",
    "В четверг разбираю ваши выпуски.",
    `/courses/live/${ids.lives[0]}`,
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

export const roles = [
  "new",
  "empty",
  "bought",
  "learner",
  "member",
  "joined",
  "lapsed",
];
// Rights, progress and saved places of each synthetic reader.
export async function people({ ids, as, sql, purchase, offer }) {
  const course = (key, title) =>
    offer(title, 490000, [
      { kind: "course", id: ids.courses[key], title, days: null },
      ...(key === "first"
        ? [
            {
              kind: "community",
              id: groups.course,
              title: communityTargets[0].title,
              days: null,
            },
          ]
        : []),
    ]);
  const club = (title, amount, months) =>
    offer(title, amount, [
      { kind: "club", id: ids.clubId, title: "Клуб", days: null, months },
    ]);
  const offers = {
    club6: await club("Клуб", 600000, 6),
    club12: await club("Клуб · год", 990000, 12),
    first: await course("first", "Первый выпуск"),
    free: await course("free", "Старт за вечер"),
  };
  const accounts = {};
  for (const [i, role] of roles.entries()) {
    accounts[role] = (await as(role, "account")).accountId;
    if (!["new", "empty", "bought"].includes(role))
      await sql("telegram-link", {
        account: accounts[role],
        telegram: 7000 + i,
      });
  }
  for (const role of ["bought", "learner", "member", "lapsed"])
    await purchase(role, offers.first);
  for (const role of ["learner", "lapsed"]) await purchase(role, offers.free);
  for (const role of ["member", "joined", "lapsed"])
    await purchase(role, offers.club6);
  await sql("club-ended", { account: accounts.lapsed });
  const lesson = (key, title) =>
    `courses/${ids.courses[key]}/lessons/${ids[title]}/progress`;
  await as("member", `lessons/${ids["Чистый голос без студии"]}/bookmark`, {
    saved: true,
  });
  for (const role of ["learner", "member", "lapsed"]) {
    for (const title of courses[3].entries)
      await as(role, lesson("free", title), { completed: true });
    for (const title of [
      "Как устроен курс",
      "Идея и формат",
      "Кто твой слушатель",
      "План выпуска",
      "Шаблоны для записи",
      "Сценарий без бумажки",
    ])
      await as(role, lesson("first", title), { completed: true });
    await as(role, lesson("first", "Первый дубль"), { visit: true });
    await as(role, `lessons/${ids.guide}/bookmark`, { saved: true });
  }
  await as("member", lesson("sound", "Что слышит слушатель"), {
    completed: true,
  });
  await as("member", lesson("sound", "Чистый голос без студии"), {
    visit: true,
  });
  for (const key of ["howclub", "publish", "car", "guide", "review", "plan"])
    await as("member", `lessons/${ids[key]}/progress`, { visit: true });
  for (const [role, title, seconds] of [
    ["learner", "Первый дубль", 220],
    ["lapsed", "Первый дубль", 220],
    ["member", "Первый дубль", 220],
    ["member", "Чистый голос без студии", 252],
  ])
    await sql("stopped-at", {
      account: accounts[role],
      seconds,
      material: ids[title],
    });
  // The bot file is received before the bookmarks, as in the prototype's history.
  for (const role of ["bought", "learner", "member", "lapsed"])
    await sql("personal-material", {
      account: accounts[role],
      material: ids.plan,
    });
  return { offers, accounts };
}
