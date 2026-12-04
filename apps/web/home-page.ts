import type { z } from "zod";
import type { announcement } from "../../packages/contracts/announcements.js";
import type { Cabinet, CourseCard } from "../../packages/contracts/cabinet.js";
import type { communityView } from "../../packages/contracts/community.js";
import type { ReaderGuide } from "../../packages/contracts/club-guides.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { newsBoard } from "./announcements-page.js";
import {
  cabinetPage,
  clock,
  hero,
  isMember,
  longDate,
  progressOf,
  sectionHead,
} from "./cabinet-shell.js";
import {
  courseCard,
  courseMeta,
  courseRoute,
  ownCourses,
  kindLabel,
  lead,
  materialCard,
  row,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import { liveRow, nextSession } from "./live-page.js";

type Community = z.infer<typeof communityView> & {
  // The first steps concern only the club's own chats.
  club: z.infer<typeof communityView>["rows"];
};
export interface HomeData {
  cabinet: Cabinet;
  programme: LearnerProgramme | null;
  news: z.infer<typeof announcement>[] | null;
  lives: LiveItem[] | null;
  cards: KnowledgeCard[] | null;
  files: {
    id?: string | undefined;
    title: string;
    source?: string | null | undefined;
  }[];
  guides: ReaderGuide[];
  community: Community | null;
  payment?: string;
}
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
export function tiles(items: Tile[]) {
  return `<div class="navtiles">${items.map((t) => `<a class="navt${t.cls ? " " + t.cls : ""}" href="${h(t.route)}"><span class="navti">${icon(t.icon, 22)}</span><span class="navtl">${h(t.label)}</span></a>`).join("")}</div>`;
}
function navigationCard(data: HomeData) {
  const { guides, community, lives } = data;
  const guide = guides.find((g) => g.kind === "navigation");
  const steps = community?.club ?? [];
  const unfinished =
    community && steps.length
      ? !community.linked || steps.some((s) => s.state !== "member")
      : false;
  if (unfinished && community) {
    const all = [
      {
        label: "Telegram",
        icon: "doc",
        route: "/account#connect-telegram",
        done: community.linked,
        next: "подключи Telegram",
      },
      ...steps.map((s) => ({
        label: s.title,
        icon: "chat",
        route: "/club#community",
        done: s.state === "member",
        next:
          s.kind === "channel"
            ? `вступи в канал «${s.title}»`
            : `вступи в группу «${s.title}»`,
      })),
    ];
    const current = all.find((s) => !s.done);
    return `<div class="navc"><a class="navch" href="/club#community"><span class="navct">Первые шаги</span><span class="mono navcn">${all.filter((s) => s.done).length} из ${all.length}</span>${icon("chevron", 18)}</a>${tiles(all.map((s) => ({ label: s.label, route: s.route, icon: s.done ? "done" : s.icon, cls: s.done ? "done" : s === current ? "cur" : "" })))}${current ? `<span class="navnext">Дальше: ${h(current.next)}</span>` : ""}</div>`;
  }
  // The opening section explains the club itself; the shortcuts lead further.
  const all = guide?.sections ?? [];
  const first = all.length > 2 ? 1 : 0;
  const items: Tile[] = all.slice(first, first + 2).map((s, i) => ({
    label: (s.title.split(":")[0] ?? s.title).trim(),
    route: "/club/navigation#nv-" + (first + i),
    icon: i ? "star" : "first",
  }));
  if (lives?.length)
    items.push({ label: "Эфиры", route: "/courses/live", icon: "radio" });
  const chat = steps.find((s) => s.state === "member");
  items.push(
    chat
      ? { label: "Чат", route: "/communities/" + chat.id, icon: "chat" }
      : { label: "Знания", route: "/courses/library", icon: "book" },
  );
  const route = guide ? "/club/navigation" : "/club";
  return `<div class="navc"><a class="navch" href="${route}"><span class="navct">${guide ? "Навигация" : "Клуб"}</span>${icon("chevron", 18)}</a>${tiles(items)}</div>`;
}
function continueCard(course: CourseCard, programme: LearnerProgramme | null) {
  const resume = course.progress?.resume;
  if (!resume) return "";
  const { text, started } = progressOf(course);
  const stopped = course.stopped;
  const kicker = stopped
    ? "Продолжить с " + clock(stopped.position)
    : started
      ? "Продолжить · " + text
      : "Начать курс";
  const pct =
    stopped?.seconds && stopped.position
      ? Math.round((100 * stopped.position) / stopped.seconds)
      : 0;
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
    ...(data.community?.rows.length
      ? [
          {
            label: "Группа",
            route: courseRoute(course.id) + "#community",
            icon: "chat",
          },
        ]
      : []),
    ...(data.lives?.length
      ? [{ label: "Эфиры", route: "/courses/live", icon: "radio" }]
      : []),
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
function personalMaterialRows(data: Pick<HomeData, "cards" | "files">) {
  const own = (data.cards ?? [])
    .filter((c) => c.saved || c.received.length)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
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
function ownMaterials(data: HomeData) {
  const rows = personalMaterialRows(data).slice(0, 3);
  const chats = (data.community?.rows ?? [])
    .filter((c) => c.state === "member")
    .map((c) =>
      row({
        title: h(c.title),
        sub: "Telegram",
        route: c.url ?? "/communities/" + c.id,
        lead: lead("chat", "ic-tg"),
        external: Boolean(c.url),
      }),
    );
  return (
    (rows.length
      ? `<div>${sectionHead("Мои материалы", { label: "Все", route: "/courses/library?filter=mine" })}<div class="rows">${rows.join("")}</div></div>`
      : "") +
    (chats.length
      ? `<div>${sectionHead("Сообщества")}<div class="rows">${chats.join("")}</div></div>`
      : "")
  );
}
function parts(data: HomeData): Part[] {
  const { cabinet, programme, lives } = data;
  const member = isMember(cabinet);
  const out: Part[] = [];
  if (data.payment) out.push(part(data.payment));
  const started = cabinet.courses.find(
    (c) => progressOf(c).started && !c.progress?.completedAt,
  );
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
  const own = ownMaterials(data);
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
  if (member) {
    out.push(part(navigationCard(data), true), part(board));
    if (started) out.push(part(continueCard(started, programme)));
    out.push(part(schedule, true));
    if (cabinet.courses.length)
      out.push(
        part(
          sectionHead("Мои курсы", { label: "Все", route: "/courses?mine=1" }) +
            `<div class="cshelf">${ownCourses(cabinet.courses).map(courseCard).join("")}</div>`,
        ),
      );
    const fresh = standalone.slice(0, 3);
    const news = standalone.filter((c) => c.fresh).length;
    out.push(
      part(feed(news ? "Новое · " + news : "Новое", fresh, "Вся лента")),
    );
  } else {
    if (cabinet.club.previous && !cabinet.author)
      out.push(
        part(
          `<div class="lapse">${icon("crown", 20)}<b>Клуб закончился</b><a class="btn sm btn-acc" href="/club">Продлить</a></div>`,
        ),
      );
    const [first, ...rest] = cabinet.courses;
    if (first) {
      out.push(part(heroCourse(first, data)));
      if (programme?.id === first.id) out.push(part(nextLessons(programme)));
    }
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
  }
  if (!data.cards) out.push(part(failed("Не удалось загрузить материалы")));
  if (own) out.push(part(`<div class="rowsgrid">${own}</div>`, true));
  return out.filter((p) => p.body);
}
function personalMenu(tab?: "courses" | "materials") {
  return [
    {
      label: "Мои курсы",
      route: "/?tab=courses",
      icon: "grid",
      on: tab === "courses",
    },
    {
      label: "Мои материалы",
      route: "/?tab=materials",
      icon: "mark",
      on: tab === "materials",
    },
  ];
}
export function personalHomePage(
  cabinet: Cabinet,
  tab: "courses" | "materials",
  materials?: { cards: HomeData["cards"]; files: HomeData["files"] | null },
) {
  const title = tab === "courses" ? "Мои курсы" : "Мои материалы";
  const rows = materials
    ? personalMaterialRows({
        cards: materials.cards,
        files: materials.files ?? [],
      })
    : cabinet.courses.map(courseCard);
  const error =
    materials && (!materials.cards || !materials.files)
      ? failed("Не удалось загрузить материалы", "/?tab=materials")
      : "";
  const list = rows.length
    ? `<div class="sec ${tab === "courses" ? "cshelf" : "rows"}">${rows.join("")}</div>`
    : error
      ? ""
      : `<p class="empty">${tab === "courses" ? "Пока нет курсов" : "Пока нет материалов"}</p>`;
  return cabinetPage({
    title,
    cabinet,
    section: "home",
    menu: personalMenu(tab),
    body: `<div class="page">${hero(title, cabinet)}${list}${error}</div>`,
  });
}
export function homePage(data: HomeData) {
  const { cabinet } = data;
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
  const quiet = cabinet.club.expires
    ? `<a class="quiet" href="/club">${icon("crown", 14)}Участник клуба · до ${longDate(cabinet.club.expires)}</a>`
    : "";
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    menu: personalMenu(),
    body: `<div class="page">${hero("Главная", cabinet)}${quiet}${
      all.length
        ? `<div class="hgrid ${two ? "two" : "one"}"><div class="hm">${column(false)}</div>${two ? `<div class="hs">${column(true)}</div>` : ""}</div>`
        : '<div class="emptycard" style="margin-top: 16px"><div class="bt">Здесь появятся твои курсы и материалы</div><a class="btn btn-pri" href="/courses/library">Знания</a></div>'
    }</div>`,
    scripts: ["/home.js", "/live.js"],
  });
}
