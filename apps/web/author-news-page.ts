import { authorPage } from "./author-page.js";
import { escapeHtml as h } from "./html.js";
import type { newsList } from "./announcements-page.js";

export function composeNews(
  courses: { id: string; title: string }[],
  params: URLSearchParams,
  _published: ReturnType<typeof newsList>,
) {
  const courseId = params.get("course");
  const title = params.get("title") ?? "";
  const link = params.get("link") ?? "";
  return authorPage(
    "Новое объявление",
    `<form id="announcement"><label>Аудитория <select required name="audience"><option value="">Выбери аудиторию</option>${courses.map((c) => `<option value="${c.id}" ${c.id === courseId ? "selected" : ""}>${h(c.title)}</option>`).join("")}<option value="club">Клуб</option></select></label><p><label>Заголовок <input required maxlength="200" name="title" value="${h(title)}"></label></p><p><label>Текст <textarea required name="text" maxlength="1500"></textarea></label></p><p><label>Ссылка <input name="link" maxlength="2048" value="${h(link)}"></label></p><label><input type="checkbox" name="publish" checked>Опубликовать на главной</label><label><input type="checkbox" name="notify">Отправить через Telegram</label><p><button>Подтвердить</button></p></form>`,
  );
}
