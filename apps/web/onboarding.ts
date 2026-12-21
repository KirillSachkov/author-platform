import type { z } from "zod";
import { communityView } from "../../packages/contracts/community.js";
import { buyerSupportLink } from "./buyer-support.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export function onboarding(scope: string, steps?: string) {
  return `<section id="community" aria-label="С чего начать" data-community="${h(scope)}"${steps === undefined ? "" : " data-ready"}>${steps ?? ""}</section><p class="ferr" data-community-message role="status"></p><script type="module" src="/community.js"></script>`;
}

// A welcome counts as seen in the browser where it was opened.
export function welcomeSeen(cookie: string | undefined, scope: string) {
  return (/(?:^|;\s*)welcome_seen=([\w.-]*)/.exec(cookie ?? "")?.[1] ?? "")
    .split(".")
    .includes(scope);
}

export interface StepOptions {
  scope?: "course" | "club" | "target";
  seen?: boolean;
  widget?: boolean;
  // The published navigation of this course or club.
  navigation?: string | null;
}
interface Step {
  title: string;
  status: string;
  // A step of the sequence; the others only stand beside it.
  step?: boolean;
  done?: boolean;
  chat?: boolean;
  doc?: boolean;
  button?: (cls: string) => string;
}
type Row = z.infer<typeof communityView>["rows"][number];
const titles = { course: "О курсе", club: "О клубе", target: "О сообществе" };

function chatStep(row: Row, linked: boolean): Step {
  const channel = row.kind === "channel";
  const invite = (label: string) => (cls: string) =>
    `<button type="button" class="${cls}" data-invite="${row.id}" aria-label="${label}: ${h(row.title)}">${label}</button>`;
  const base = { title: row.title, step: true, chat: true };
  if (row.state === "member")
    return {
      ...base,
      done: true,
      status: channel ? "Ты в канале" : "Ты в группе",
      button: row.url
        ? (cls) =>
            `<a class="${cls}" href="${h(row.url ?? "")}" aria-label="Открыть: ${h(row.title)}">Открыть</a>`
        : invite("Открыть"),
    };
  if (row.state === "requested")
    return {
      ...base,
      status: "Заявка отправлена, бот проверяет",
      button: (cls) =>
        `<button type="button" class="${cls}" disabled>Ждём…</button>`,
    };
  if (row.state === "restricted")
    return {
      ...base,
      status: "Вступление ограничено. Обратись в поддержку",
      button: () => buyerSupportLink("btn sm btn-sec", "Написать"),
    };
  if (row.state === "unavailable")
    return {
      ...base,
      status: "Пока не удалось проверить",
      button: (cls) =>
        `<button type="button" class="${cls}" data-check>Проверить</button>`,
    };
  if (!linked)
    return {
      ...base,
      status: "Откроется после Telegram",
      button: (cls) =>
        `<button type="button" class="${cls}" data-need-telegram>Вступить</button>`,
    };
  return row.state === "preparing"
    ? {
        ...base,
        status: "Готовим доступ",
        button: (cls) =>
          `<button type="button" class="${cls}" data-check>Проверить</button>`,
      }
    : {
        ...base,
        status: channel ? "Новости и анонсы" : "Вопросы, разборы и анонсы",
        button: invite("Вступить"),
      };
}

function onboardingItems(raw: unknown, options: StepOptions) {
  const { linked, rows, introduction } = communityView.parse(raw);
  const { scope = "course", seen = false, navigation } = options;
  if (!options.widget && !introduction && !rows.length) return null;
  const welcome: Step[] = introduction
    ? [
        {
          title: "Приветствие автора",
          status:
            seen && introduction.video
              ? "Просмотрено"
              : (introduction.text ?? ""),
          ...(introduction.video
            ? {
                step: true,
                done: seen,
                button: (cls: string) =>
                  `<a class="${cls}" href="${h(introduction.video ?? "")}" target="_blank" rel="noopener" data-welcome aria-label="Смотреть приветствие автора">Смотреть</a>`,
              }
            : { doc: true }),
        },
      ]
    : [];
  const telegram: Step[] =
    options.widget || rows.length
      ? [
          {
            title: "Telegram",
            status: linked ? "Подключён" : "",
            step: true,
            done: linked,
            ...(linked
              ? {}
              : {
                  button: (cls: string) =>
                    `<a class="${cls}" href="/account#connect-telegram" target="_blank" rel="noopener" aria-label="Подключить Telegram">Подключить</a>`,
                }),
          },
        ]
      : [];
  const chats = rows.map((row) => chatStep(row, linked));
  const guide: Step[] = navigation
    ? [
        {
          title: scope === "course" ? "Навигация по курсу" : "Навигация",
          status: "",
          doc: true,
          button: (cls) =>
            `<a class="${cls}" href="${h(navigation)}">Открыть</a>`,
        },
      ]
    : [];
  if (options.widget) {
    const ordered = [...telegram, ...chats, ...welcome];
    return { ordered, steps: ordered.filter((s) => s.step), scope };
  }
  const steps = [...welcome, ...telegram, ...chats].filter((s) => s.step);
  return {
    steps,
    ordered: [...chats, ...welcome, ...telegram, ...guide],
    scope,
  };
}

export function clubProgress(raw: unknown, seen: boolean) {
  const steps = onboardingItems(raw, { scope: "club", seen })?.steps ?? [];
  return {
    steps: steps.length,
    done: steps.filter((step) => step.done).length,
  };
}

export function renderSteps(raw: unknown, options: StepOptions = {}) {
  const items = onboardingItems(raw, options);
  if (!items) return "";
  const { steps, ordered, scope } = items;
  const index = steps.findIndex((s) => !s.done);
  const current = steps[index];
  const view = (item: Step, first = false) => {
    const now = item === current;
    const mark =
      options.widget && item.done
        ? icon("check", 16)
        : item.chat
          ? icon("chat", 16)
          : item.doc
            ? icon("doc", 16)
            : item.done
              ? icon("check", 14, { style: "stroke-width: 2.6" })
              : String(steps.indexOf(item) + 1);
    const cls =
      options.widget && item.done
        ? "done"
        : item.chat
          ? now
            ? "cur"
            : "chat"
          : item.doc
            ? ""
            : item.done
              ? "done"
              : now
                ? "cur"
                : "";
    return `<div class="abr${first ? " first" : ""}"><span class="abi${cls ? " " + cls : ""}">${mark}</span><span class="abx"><span class="abn">${h(item.title)}</span><span class="abs">${h(item.status)}</span></span>${item.button?.(`btn sm ${now ? "btn-pri" : "btn-sec"}`) ?? ""}</div>`;
  };
  if (options.widget) {
    return `<div class="about clubSteps">${ordered.map((item) => view(item)).join("")}</div>`;
  }
  const tag = current ? `Шаг ${index + 1} из ${steps.length}` : "";
  const closed = current ?? ordered[0];
  return `<div class="about" data-done="${steps.filter((s) => s.done).length}" data-total="${steps.length}" data-about="${current ? "open" : "closed"}"><div data-about-open${current ? "" : " hidden"}><button type="button" class="abh" data-about-toggle aria-expanded="true"><span class="abt">${titles[scope]}</span>${tag ? `<span class="mono abtag">${tag}</span>` : ""}${icon("down", 18, { cls: "chev open" })}</button>${ordered.map((item) => view(item)).join("")}</div><div data-about-closed${current ? " hidden" : ""}>${closed ? view(closed, true) : ""}<button type="button" class="abmore" data-about-toggle aria-expanded="false">${tag ? tag + " · все шаги" : `${titles[scope]} · ещё ${ordered.length - 1}`}${icon("down", 16)}</button></div></div>`;
}
