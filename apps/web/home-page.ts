import { readerPreview } from "./reader-preview.js";
import { homePrototype } from "./home-prototype.js";
import { clubProgress } from "./onboarding.js";
import type { HomeData } from "./home-data.js";
export type { HomeData } from "./home-data.js";
import type { Cabinet, CourseCard } from "../../packages/contracts/cabinet.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import { newsBoard } from "./announcements-page.js";
import {
  cabinetPage,
  clock,
  hero,
  isMember,
  longDate,
  personalMenu,
  progressOf,
  sectionHead,
} from "./cabinet-shell.js";
import {
  courseCard,
  courseInProgress,
  courseMeta,
  courseRoute,
  kindLabel,
  lead,
  previewTile,
  materialCard,
  row,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import { liveRow, nextSession } from "./live-page.js";

interface Part {
  side?: boolean;
  body: string;
}
const part = (body: string, side = false): Part => ({ body, side });
const failed = (text: string, route = "/") =>
  `<div class="errcard" role="status"><div class="bt">${text}</div><a class="btn btn-pri" href="${h(route)}">Повторить</a></div>`;

interface Tile {
  label: string;
  route: string;
  icon: string;
  cls?: string;
}
const liveTile: Tile = {
  label: "Эфиры",
  route: "/courses/live?from=knowledge",
  icon: "radio",
  cls: "live-link",
};
export function tiles(items: Tile[]) {
  return `<div class="navtiles">${items.map((t) => `<a class="navt${t.cls ? " " + t.cls : ""}" href="${h(t.route)}"><span class="navti">${icon(t.icon, 22)}</span><span class="navtl">${h(t.label)}</span></a>`).join("")}</div>`;
}
function continueCard(course: CourseCard, programme: LearnerProgramme | null) {
  const resume = course.progress?.resume;
  if (!resume) return "";
  const { text, pct } = progressOf(course);
  const kicker =
    "Продолжить" +
    (course.stopped ? " с " + clock(course.stopped.position) : "") +
    " · " +
    text;
  const place =
    programme?.id === course.id
      ? " · " + lessonPlace(programme, resume.id)
      : "";
  return `<a class="contm" href="${h(resume.route)}"><span class="cmi">${icon("play", 16)}</span><span class="rt"><span class="mono">${kicker}</span><span class="rtitle">${h(resume.title)}</span><span class="rsub">${h(course.title + place)}</span><span class="cbar2"><span style="width: ${pct}%"></span></span></span>${icon("chevron", 18)}</a>`;
}
function heroCourse(course: CourseCard, data: HomeData) {
  const { pct, text, started } = progressOf(course);
  const resume = course.progress?.resume;
  const go = resume?.route ?? courseRoute(course.id);
  const items: Tile[] = [
    { label: "Программа", route: courseRoute(course.id), icon: "first" },
    ...(data.lives?.length ? [liveTile] : []),
  ];
  return `<div class="chero"><a class="chcov" aria-label="${h(course.title)}" href="${courseRoute(course.id)}">${artwork("chcov-" + course.cover)}</a><div class="chb"><h2 class="cht">${h(course.title)}</h2>${started ? `<span class="chp"><span class="bar"><span style="width: ${pct}%"></span></span><span class="mono">${text}</span></span>` : `<span class="mono mutc">${courseMeta(course)}</span>`}<a class="v4 chgo" href="${h(go)}">${icon("play", 18)}${started ? "Продолжить" : "Начать"}</a>${started && resume ? `<span class="chl">${h(resume.title)}${course.stopped ? " · " + clock(course.stopped.position) : ""}</span>` : ""}<div class="ltiles">${tiles(items)}</div></div></div>`;
}
function nextLessons(programme: LearnerProgramme) {
  const ordered = programme.materials;
  const at = ordered.findIndex((m) => m.id === programme.progress?.resume?.id);
  const next = ordered
    .slice(at + 1)
    .filter((m) => !m.completed)
    .slice(0, 3);
  return next.length
    ? sectionHead("Дальше", {
        label: "Программа",
        route: courseRoute(programme.id),
      }) +
        `<div class="rows">${next
          .map((m) =>
            row({
              title: h(m.title),
              sub: h(lessonPlace(programme, m.id)),
              route: m.route ?? `/courses/${programme.id}/lessons/${m.id}`,
              lead: lead(m.video ? "video" : "text"),
            }),
          )
          .join("")}</div>`
    : "";
}
function personalMaterialRows(
  data: Pick<HomeData, "cards" | "files">,
  tiles = false,
) {
  const own = (data.cards ?? [])
    .filter((c) => c.saved || c.received.length)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
  if (tiles)
    return [
      ...data.files.map(
        (f) =>
          `<a class="kc" href="/courses/library${f.id ? "#file-" + h(f.id) : "?filter=mine"}">${previewTile(h(f.title), "Файл", artwork("cover-first"), "template")}</a>`,
      ),
      ...own.map((c) => materialCard(c)),
    ];
  return [
    ...data.files.map((f) =>
      row({
        title: h(f.title),
        sub: "Получен в боте" + (f.source ? " · " + h(f.source) : ""),
        route: f.id
          ? "/courses/library#file-" + f.id
          : "/courses/library?filter=mine",
        lead: lead("clip"),
      }),
    ),
    ...own.map((c) => {
      const received = c.received[0];
      const route = c.route ?? "/courses/library";
      return row({
        title: h(c.title),
        sub: received
          ? (received.source === "Личная выдача"
              ? received.source
              : "Получен в боте") + (c.recent ? " · " + longDate(c.recent) : "")
          : "Сохранено · " +
            (c.courses[0]
              ? `Курс «${h(c.courses[0].title)}»`
              : kindLabel(c.fact)),
        route,
        lead: received ? lead("clip") : lead("mark", "ic-gold", 18),
      });
    }),
  ];
}
function communityLinks(community: HomeData["community"]) {
  if (!community?.rows.length) return "";
  const links = community.rows.map((chat) => {
    const direct = chat.state === "member" ? chat.url : undefined;
    return row({
      title:
        community.rows.length === 1 ? "Сообщество sachkov.dev" : h(chat.title),
      sub: direct
        ? "Открыть в Telegram"
        : community.linked
          ? "Доступ к сообществу"
          : "Подключить Telegram",
      route: direct ?? "/communities/" + chat.id,
      lead: lead("tg", "ic-tg"),
      external: Boolean(direct),
    });
  });
  return `<div class="rows home-communities">${links.join("")}</div>`;
}
function renewal(cabinet: Cabinet) {
  return !isMember(cabinet) && cabinet.club.previous && !cabinet.author
    ? `<div class="lapse">${icon("crown", 20)}<b>Клуб закончился</b><a class="btn sm btn-acc" href="/club">Продлить</a></div>`
    : "";
}
function parts(data: HomeData): Part[] {
  const { cabinet, programme, lives } = data;

  const out: Part[] = [];
  if (data.payment) out.push(part(data.payment));

  const next = nextSession(lives ?? []);
  const board = data.news
    ? newsBoard(data.news, lives ?? [])
    : failed("Не удалось загрузить объявления");
  const schedule = !lives
    ? failed("Не удалось загрузить эфиры")
    : next
      ? sectionHead("Ближайший эфир", {
          label: "Все эфиры",
          route: "/courses/live",
        }) + `<div class="rows">${liveRow(next)}</div>`
      : "";
  const community = part(communityLinks(data.community), true);
  const own = personalMaterialRows(data).slice(0, 3);
  const feed = (title: string, cards: KnowledgeCard[], link?: string) =>
    cards.length
      ? sectionHead(
          title,
          link ? { label: link, route: "/courses/library" } : undefined,
        ) +
        `<div class="feed">${cards.map((c) => materialCard(c)).join("")}</div>`
      : "";
  const standalone = (data.cards ?? [])
    .filter((c) => c.route && !c.courses.length)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  out.push(part(renewal(cabinet)));
  const [first, ...rest] = cabinet.courses;
  if (first) out.push(part(heroCourse(first, data)));
  out.push(community);
  if (first && programme?.id === first.id)
    out.push(part(nextLessons(programme)));
  out.push(part(board));
  if (rest.length)
    out.push(
      part(
        sectionHead("Ещё курсы") +
          `<div class="cshelf">${rest.map(courseCard).join("")}</div>`,
      ),
    );
  out.push(part(schedule, true));
  if (!first) {
    const open = feed("Материалы", standalone);
    // The public heading keeps the room of its hidden link.
    out.push(
      part(
        open.replace(
          "</h2>",
          '</h2><span class="link hide" aria-hidden="true"></span>',
        ),
      ),
    );
  }
  if (!data.cards) out.push(part(failed("Не удалось загрузить материалы")));
  if (own.length)
    out.push(
      part(
        sectionHead("Мои материалы", {
          label: "Все",
          route: "/?tab=materials",
        }) + `<div class="rows">${own.join("")}</div>`,
        true,
      ),
    );
  const guide = data.guides.find((g) => g.kind === "navigation");
  if (guide)
    out.push(
      part(
        `<div class="rows">${row({ title: h(guide.title), sub: "Навигация по клубу", route: "/club/navigation", lead: lead("compass") })}</div>`,
        true,
      ),
    );
  return out.filter((p) => p.body);
}
export function personalHomePage(
  cabinet: Cabinet,
  tab: "courses" | "materials",
  materials?: { cards: HomeData["cards"]; files: HomeData["files"] | null },
) {
  const title = tab === "courses" ? "Мои курсы" : "Мои материалы";
  const rows = materials
    ? personalMaterialRows(
        {
          cards: materials.cards,
          files: materials.files ?? [],
        },
        !!readerPreview,
      )
    : cabinet.courses.map(courseCard);
  const error =
    materials && (!materials.cards || !materials.files)
      ? failed("Не удалось загрузить материалы", "/?tab=materials")
      : "";
  const list = rows.length
    ? `<div class="sec ${tab === "courses" ? "cshelf" : readerPreview ? "kc-grid" : "rows"}">${rows.join("")}</div>`
    : error
      ? ""
      : `<p class="empty">${tab === "courses" ? "Пока нет курсов" : "Пока нет материалов"}</p>`;
  return cabinetPage({
    title,
    cabinet,
    section: "home",
    menu: personalMenu(tab),
    scripts: readerPreview && materials ? ["/knowledge.js"] : [],
    body: `<div class="page${readerPreview && materials ? " kp" : ""}">${hero(title, cabinet, "navigation")}${list}${error}</div>`,
  });
}
// Home uses the reader's existing routes. No local role is required.
function dashboard(data: HomeData) {
  const member = isMember(data.cabinet);
  const { cabinet, community, programme, lives, cards, news } = data;
  const shortcuts: Tile[] = [];
  const chat =
    community?.rows.find((c) => c.kind === "group") ?? community?.rows[0];
  if (member && chat)
    shortcuts.push({
      label: chat.kind === "group" ? "Чат клуба" : "Канал",
      route:
        chat.state === "member" && chat.url
          ? chat.url
          : "/communities/" + chat.id,
      icon: "chat",
    });
  if (cabinet.lives || lives?.length) shortcuts.push(liveTile);
  if (!readerPreview || cards?.some((c) => c.saved && c.route))
    shortcuts.push({
      label: "Закладки",
      route: "/courses/library?filter=saved",
      icon: "mark",
    });
  if (member && data.guides.some((g) => g.kind === "navigation"))
    shortcuts.push({
      label: readerPreview ? "Маршруты" : "Навигация",
      route: "/club/navigation",
      icon: "compass",
    });
  const { steps, done } =
    member && community
      ? clubProgress(community, data.seen)
      : { steps: 0, done: 0 };
  const start =
    done < steps
      ? `<a class="start-club" href="/club#community"><span class="meter" style="--pct:${(100 * done) / steps}%"><b>${done}/${steps}</b></span><span class="rt"><span class="rtitle">Знакомство с клубом</span></span>${icon("chevron", 18)}</a>`
      : "";
  const errors = [
    !community && failed("Не удалось загрузить сообщества"),
    !news && failed("Не удалось загрузить объявления"),
    !cards && failed("Не удалось загрузить материалы"),
    !lives && failed("Не удалось загрузить эфиры"),
  ]
    .filter(Boolean)
    .join("");
  if (readerPreview) {
    const received = personalMaterialRows({
      files: data.files,
      cards: cards?.filter((c) => c.route && !c.saved) ?? null,
    }).slice(0, 3);
    return cabinetPage({
      title: "Главная",
      cabinet,
      section: "home",
      menu: personalMenu("overview"),
      body: homePrototype(data, {
        errors,
        shortcuts: shortcuts.length ? tiles(shortcuts) : "",
        start,
        community: member ? "" : communityLinks(community),
        lessons:
          cabinet.courses.length === 1 &&
          programme &&
          programme.full &&
          programme.id === cabinet.courses[0]?.id
            ? nextLessons(programme)
            : "",
        received: received.length
          ? sectionHead("Мои материалы", {
              label: "Все",
              route: "/?tab=materials",
            }) +
            '<div class="rows">' +
            received.join("") +
            "</div>"
          : "",
        renewal: renewal(cabinet),
      }),
      scripts: ["/home.js", "/live.js", "/knowledge.js"],
    });
  }
  const current = cabinet.courses.find(courseInProgress);
  const next = nextSession(lives ?? []);
  const flow = [
    start,
    current ? continueCard(current, programme) : "",
    next ? liveRow(next) : "",
  ].join("");
  const heading = (name: string, route: string) =>
    sectionHead(name, { label: "Все", route });
  const fresh = (cards ?? [])
    .filter((c) => c.route && c.club && !c.courses.length)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    )
    .slice(0, 6);
  const covers = ["sound", "light", "first", "free"];
  const notices = news?.length
    ? `<section>${heading("Объявления", "/courses/announcements")}${newsBoard(news.slice(0, 2), lives ?? [])}</section>`
    : "";
  const latest = fresh.length
    ? `<section>${heading("Свежее в клубе", "/courses/library")}<div class="latest">${fresh.map((card, i) => `<a href="${h(card.route!)}"><span class="art">${card.fact?.image ? `<img alt="" loading="lazy" src="/api/v1/lessons/${card.id}/assets/${card.fact.image}">` : artwork("cover-" + covers[i % covers.length])}${card.fact?.kind === "video" && card.fact.seconds ? `<span class="stamp">${icon("play", 12)}${clock(card.fact.seconds)}</span>` : ""}</span><b>${h(card.title)}</b><span class="rsub">${h(card.fact?.kind === "video" ? "Видео" : kindLabel(card.fact))}</span></a>`).join("")}</div></section>`
    : "";
  const courses =
    !flow && !notices && !latest && cabinet.courses.length
      ? `<section>${sectionHead("Мои курсы")}<div class="cshelf">${cabinet.courses.map(courseCard).join("")}</div></section>`
      : "";
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    menu: personalMenu("overview"),
    body: `<div class="day-page"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}${tiles(shortcuts)}${flow ? `<div class="day-flow">${flow}</div>` : ""}${notices}${latest}${courses}${errors}</div>`,
    scripts: ["/home.js", "/live.js"],
  });
}
export function homePage(data: HomeData) {
  const { cabinet } = data;
  if (readerPreview || isMember(cabinet)) return dashboard(data);
  const all = parts(data);
  const column = (side: boolean) =>
    all
      .map((p, i) =>
        (two && Boolean(p.side)) === side
          ? `<div class="sec" style="order: ${i}">${p.body}</div>`
          : "",
      )
      .join("");
  // A side column alone would leave the main one empty.
  const two = all.some((p) => p.side) && all.some((p) => !p.side);
  const quiet = cabinet.club.lifetime
    ? '<a class="quiet" href="/club">Клуб · Бессрочный доступ</a>'
    : cabinet.club.expires
      ? `<a class="quiet" href="/club">${icon("crown", 14)}Участник клуба · до ${longDate(cabinet.club.expires)}</a>`
      : "";
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    menu: personalMenu("overview"),
    body: `<div class="page">${hero("Главная", cabinet, "navigation")}${quiet}${
      all.length
        ? `<div class="hgrid ${two ? "two" : "one"}"><div class="hm">${column(false)}</div>${two ? `<div class="hs">${column(true)}</div>` : ""}</div>`
        : '<div class="emptycard" style="margin-top: 16px"><div class="bt">Здесь появятся твои курсы и материалы</div><a class="btn btn-pri" href="/courses/library">Знания</a></div>'
    }</div>`,
    scripts: ["/home.js", "/live.js"],
  });
}
