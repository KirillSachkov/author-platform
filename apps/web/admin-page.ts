import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { authorView } from "../../packages/contracts/identity.js";
import {
  course,
  courseSummary,
  lessonInfo,
  placements,
  unpublished,
} from "../../packages/contracts/programmes.js";
import { changedParts } from "./draft-programme.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { plural } from "./cabinet-shell.js";
import { escapeHtml as h } from "./html.js";
import { authorLive } from "./author-routes.js";
import { readLives } from "./live-page.js";
import {
  clubTitles,
  inPeriod,
  kpis,
  monthBars,
  paidOrders,
  periodSwitch,
  readOffers,
  readPayments,
  readRefunded,
  salesKpis,
  since,
} from "./admin-sales-page.js";
import {
  adminDate,
  adminHead,
  adminRow,
  adminShell,
  adminTitle,
  emptyRow,
  rowLink,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
const zone = { timeZone: "Europe/Moscow" } as const;

export async function readAuthor(cookie: string) {
  const reply = await fetch(new URL("/api/v1/author", process.env.API_URL), {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error("Author unavailable");
  return authorView.parse(await reply.json());
}

async function programmeCommand(cookie: string, body: unknown) {
  const reply = await fetch(new URL("/api/v1/courses", process.env.API_URL), {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error("Programmes unavailable");
  return (await reply.json()) as unknown;
}
const programme = z.object({ course, materials: z.array(lessonInfo) });
export async function readProgrammes(cookie: string) {
  const { courses } = z
    .object({ courses: z.array(courseSummary) })
    .parse(await programmeCommand(cookie, { action: "list" }));
  const programmes = [];
  // One programme at a time keeps a long catalogue from crowding the database.
  for (const { id } of courses) {
    const view = programme.parse(
      await programmeCommand(cookie, { action: "read", courseId: id }),
    );
    const pending = unpublished(view.course, view.materials);
    programmes.push({
      ...view.course,
      lessons: placements(view.course.entries).filter((l) => !l.optional)
        .length,
      drafts: pending.lessons.map((m) => m.title),
      pending,
    });
  }
  return programmes;
}
export type Programme = Awaited<ReturnType<typeof readProgrammes>>[number];
export const draftsCount = (n: number) =>
  plural(n, ["черновик", "черновика", "черновиков"]);

// What the author is told about the publication of a programme.
export function publicationState(p: Programme) {
  return !p.published
    ? "new"
    : p.drafts.length
      ? "drafts"
      : p.pending.programme
        ? "changes"
        : "published";
}
function attentionTitle(p: Programme) {
  if (p.drafts.length)
    return `${draftsCount(p.drafts.length)} в курсе «${p.title}»`;
  return p.published
    ? `Изменения в курсе «${p.title}»`
    : `Курс «${p.title}» не опубликован`;
}
function attentionDetails(p: Programme) {
  const names =
    p.drafts.slice(0, 2).join(", ") + (p.drafts.length > 2 ? "…" : "");
  const parts = changedParts(p.pending);
  const programme = p.published
    ? parts.charAt(0).toUpperCase() + parts.slice(1)
    : "Не опубликован";
  // A heading that already says so is not repeated.
  return p.drafts.length || p.published
    ? [names, programme].filter(Boolean).join(" · ")
    : "";
}
function attention(
  programmes: Programme[],
  lives: Awaited<ReturnType<typeof readLives>>,
) {
  const courses = programmes
    .filter((p) => publicationState(p) !== "published")
    .map((p) =>
      adminRow({
        icon: "edit",
        tone: "gold",
        title: h(attentionTitle(p)),
        sub: h(attentionDetails(p)),
        route: "/author/courses/" + p.id,
        aside: rowLink("Открыть"),
      }),
    );
  const recordings = lives
    .filter((e) => e.started && !e.materials.length)
    .map((e) =>
      adminRow({
        icon: "video",
        tone: "ink",
        title: `Эфир ${adminDate(e.at)} без записи`,
        sub: h(e.title),
        route: `${authorLive}/${e.id}`,
        aside: rowLink("Прикрепить"),
      }),
    );
  // Of five rows one or two are kept for recordings, however many courses wait.
  const kept = courses.slice(0, 5 - Math.min(2, recordings.length));
  return (
    [...kept, ...recordings].slice(0, 5).join("") ||
    emptyRow("В курсах всё опубликовано.")
  );
}
function purchaseTime(at: string | undefined, now: Date) {
  if (!at) return "";
  const day = (value: Date) => value.toLocaleDateString("ru", zone);
  if (day(new Date(at)) === day(now))
    return adminDate(at, { hour: "2-digit", minute: "2-digit" });
  return day(new Date(at)) === day(new Date(now.getTime() - 86400000))
    ? "вчера"
    : adminDate(at, { day: "numeric", month: "short" });
}
// Each block is loaded on its own: one unavailable source leaves the others in place.
const optional = <T>(value: Promise<T>) => value.catch(() => null);

export async function serveAuthor(req: IncomingMessage, res: ServerResponse) {
  const access = await readAuthorAccess(req.headers.cookie);
  if (access !== 200) {
    sendClosed(res, access);
    return;
  }
  const cookie = req.headers.cookie ?? "";
  const now = new Date();
  const url = new URL(req.url ?? "/author", "http://localhost");
  const period = url.searchParams.get("period") === "year" ? "year" : "month";
  const [payments, refunded, orders, offers, programmes, lives] =
    await Promise.all([
      optional(readPayments(cookie)),
      optional(readRefunded(req)),
      optional(paidOrders(req, 1)),
      optional(readOffers(cookie)),
      optional(readProgrammes(cookie)),
      optional(readLives(cookie)),
    ]);
  const drafts = programmes?.reduce((n, p) => n + p.drafts.length, 0);
  const coming = lives?.filter(
    (e) => !e.started && Date.parse(e.at) > now.getTime(),
  );
  const money =
    payments && refunded ? salesKpis(payments, refunded, period, now) : [];
  const tiles = [
    ...money,
    ...(drafts === undefined
      ? []
      : [{ label: "Черновики", value: String(drafts) }]),
    ...(coming
      ? [{ label: "Эфиры впереди", value: String(coming.length) }]
      : []),
  ];
  const clubs = clubTitles(offers?.offers ?? []);
  const paidAt = new Map(payments?.map((p) => [p.order_id, p.confirmed_at]));
  const sales =
    orders
      ?.slice(0, 3)
      .map((o) => {
        const club = clubs.has(o.title);
        const contact = o.email ?? "Без почты";
        return `<a class="row" href="/author/support/${o.id}"><span class="av${club ? " gold" : ""}">${h(contact.charAt(0).toUpperCase())}</span><span class="rt"><span class="rtt adm-cut">${h(contact)}</span><span class="rts">${h(o.title)}</span></span><span class="mono">${purchaseTime(paidAt.get(o.id), now)}</span></a>`;
      })
      .join("") ?? emptyRow("Не удалось загрузить покупки.");
  const schedule =
    coming
      ?.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
      .slice(0, 2)
      .map((e) => {
        const scope = e.courseId
          ? (programmes?.find((p) => p.id === e.courseId)?.title ?? "Курс")
          : "Клуб";
        return `<a class="row" href="${authorLive}/${e.id}"><span style="width: 44px; height: 48px; border-radius: 12px; background: var(--goldbg); display: flex; flex-direction: column; align-items: center; justify-content: center; flex: none"><b style="font-size: 18px">${adminDate(e.at, { day: "numeric" })}</b><span class="mono" style="color: var(--goldink)">${adminDate(e.at, { month: "short" }).slice(0, 3)}</span></span><span class="rt"><span class="rtt">${h(e.title)}</span><span class="rts">${h(scope)} · ${adminDate(e.at, { hour: "2-digit", minute: "2-digit" })}</span></span></a>`;
      })
      .join("") ?? emptyRow("Не удалось загрузить расписание.");
  const chart =
    payments && refunded
      ? `<div class="card"><div style="display: flex; justify-content: space-between"><span class="h2">Выручка</span><span class="mono mut">12 месяцев</span></div>${monthBars(inPeriod(payments, since(now, 11)), refunded, now)}</div>`
      : `<div class="card"><p class="lead">Не удалось загрузить платежи.</p></div>`;
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Обзор",
      active: "overview",
      body: `${adminHead("Обзор", periodSwitch("/author", period, ["Месяц", "Год"]))}
${kpis(tiles)}
<div class="g2" style="margin-top: 16px; align-items: start">${chart}
<div><div class="sh" style="margin-top: 0"><h2 class="h2">Требует внимания</h2></div><div class="rows">${programmes && lives ? attention(programmes, lives) : emptyRow("Не удалось загрузить программы и эфиры.")}</div></div></div>
<div class="g2" style="margin-top: 8px; align-items: start"><div>${adminTitle("Последние покупки", '<a class="link" href="/author/payments">Все</a>')}<div class="rows">${sales || emptyRow("Покупок пока нет.")}</div></div><div>${adminTitle("Ближайшие эфиры", `<a class="link" href="${authorLive}">Расписание</a>`)}<div class="rows">${schedule || emptyRow("Эфиры пока не запланированы.")}</div></div></div>`,
    }),
  );
}
