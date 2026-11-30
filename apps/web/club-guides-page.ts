import {
  guideWorkspace,
  readerGuide,
} from "../../packages/contracts/club-guides.js";
import { escapeHtml as h } from "./html.js";
const path = "/api/v1/courses/club/guides";
export async function publishedGuides(cookie: string, course?: string) {
  const response = await fetch(
    new URL(
      path + (course ? "?course=" + encodeURIComponent(course) : ""),
      process.env.API_URL,
    ),
    {
      headers: { cookie },
    },
  );
  if (response.status === 401) return "";
  if (!response.ok) throw new Error("Club guides unavailable");
  const guides = readerGuide
    .array()
    .parse(((await response.json()) as { guides: unknown }).guides);
  return guides
    .map(
      (g) =>
        `<section class="panel club-guide" id="guide-${g.id}"><small>${g.kind === "collection" ? "Подборка" : "Навигатор клуба"}</small><h2>${h(g.title)}</h2>${g.sections
          .map(
            (s) =>
              `<h3>${h(s.title)}</h3><ol>${s.steps
                .map((t) => {
                  const route =
                    t.kind === "material"
                      ? t.route +
                        "?fromGuide=" +
                        g.id +
                        (course ? "&guideCourse=" + course : "")
                      : t.route;
                  return `<li><a href="${h(route)}">${h(t.title)}</a></li>`;
                })
                .join("")}</ol>`,
          )
          .join("")}</section>`,
    )
    .join("");
}
export async function editorPage(cookie: string, id: string | null) {
  const r = await fetch(new URL(path, process.env.API_URL), {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ action: "list" }),
  });
  if (!r.ok)
    return { status: r.status, content: "<h1>Доступ к редактору закрыт</h1>" };
  const workspace = guideWorkspace.parse(await r.json());
  const current = workspace.guides.find((g) => g.id === id);
  if (id && !current)
    return { status: 404, content: "<h1>Черновик не найден</h1>" };
  const caption =
    current?.kind === "collection" ? "Редактор подборки" : "Редактор навигации";
  const content = current
    ? `<a href="/club?edit=1">Все подборки и навигаторы</a><h1>${caption}</h1><p>${current.published ? "Есть опубликованная версия" : "Черновик"}</p><form data-guide-editor data-version="${current.version}" data-id="${current.id}"><header class="guide-head"><label>Название <input name="title" value="${h(current.draft.title)}" maxlength="200" required></label><div class="guide-actions"><button>Сохранить черновик</button><button type="button" data-preview>Предпросмотр</button><button name="publish">Опубликовать</button></div></header><section data-guide-preview class="panel" hidden></section><div class="guide-layout"><div><div data-sections></div><button type="button" data-add-section>Добавить раздел</button></div><aside class="panel guide-picker"><h2>${current.kind === "collection" ? "Добавить материал или урок" : "Добавить ссылку"}</h2><label>Найти публикацию <input type="search" data-search placeholder="Название"></label><label>Раздел <select data-destination></select></label><div data-choices></div></aside></div></form><template data-draft>${h(JSON.stringify(current.draft.sections))}</template><template data-targets>${h(JSON.stringify(workspace.targets.filter((t) => current.kind === "navigation" || t.kind === "material")))}</template>`
    : `<a href="/club">Клуб</a><h1>Подборки и навигация</h1>${workspace.guides.map((g) => `<p><a href="/club?edit=${g.id}">${h(g.draft.title)}</a> · ${g.kind === "collection" ? "Подборка" : "Навигатор"} · ${g.published ? "Опубликовано" : "Черновик"}</p>`).join("")}<form data-new-guide><label>Тип <select name="kind"><option value="collection">Подборка</option><option value="navigation">Навигатор клуба</option></select></label><label data-scope hidden>Навигатор для <select name="scope"><option value="">Клуб</option>${workspace.targets
        .filter((t) => t.kind === "course")
        .map((t) => `<option value="${t.id}">${h(t.title)}</option>`)
        .join(
          "",
        )}</select></label><label>Название <input name="title" maxlength="200" required></label><button>Создать черновик</button></form>`;
  return {
    status: 200,
    content:
      content +
      '<p role="status" data-editor-status></p><script type="module" src="/club-guides.js"></script>',
  };
}
