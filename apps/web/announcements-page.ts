import { announcementFeed } from "../../packages/contracts/announcements.js";
import { escapeHtml as h } from "./html.js";

export const newsRoute = "/courses/announcements";
export function newsItems(data: unknown, detail = false) {
  const { items } = announcementFeed.parse(data);
  return items
    .map(
      (item) =>
        `<article class="news-card"><h2>${detail ? h(item.title) : `<a href="${newsRoute}/${item.id}">${h(item.title)}</a>`}</h2><p>${h(item.text)}</p>${item.link ? `<a href="${h(item.link)}" rel="noreferrer">Перейти по ссылке</a>` : ""}</article>`,
    )
    .join("");
}

export async function homeAnnouncements(cookie: string) {
  const response = await fetch(
    new URL("/api/v1" + newsRoute, process.env.API_URL),
    { headers: { Cookie: cookie }, signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok) return "<p>Объявления временно недоступны.</p>";
  const items = newsItems(await response.json());
  return items
    ? `<section class="news-section"><h2>Объявления</h2><div class="news-cards">${items}</div><a href="${newsRoute}">Все объявления</a></section>`
    : "";
}

export function composeNews(
  courses: { id: string; title: string }[],
  params: URLSearchParams,
) {
  const courseId = params.get("course");
  const title = params.get("title") ?? "";
  const link = params.get("link") ?? "";
  return `<form id="announcement"><label>Аудитория <select required name="audience"><option value="">Выбери аудиторию</option>${courses.map((c) => `<option value="${c.id}" ${c.id === courseId ? "selected" : ""}>${h(c.title)}</option>`).join("")}<option value="club">Клуб</option></select></label><p><label>Заголовок <input required maxlength="200" name="title" value="${h(title)}"></label></p><p><label>Текст <textarea required name="text" maxlength="1500"></textarea></label></p><p><label>Ссылка <input name="link" maxlength="2048" value="${h(link)}"></label></p><label><input type="checkbox" name="publish" checked>Опубликовать на главной</label><label><input type="checkbox" name="notify">Отправить через Telegram</label><p><button>Подтвердить</button></p></form>`;
}

export function composeLink(course: string, title: string, path: string) {
  return `<a href="${newsRoute}/new?${h(new URLSearchParams({ course, title, link: path }).toString())}">Объявить на главной</a>`;
}
