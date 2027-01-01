import { previewOverview } from "./resource-overview.js";
import {
  libraryPath,
  libraryAuthorCommand,
  parseLibraryReply,
  type ClubBundle,
  type LibraryAuthorCommand,
} from "../../packages/contracts/club-library.js";
import { adminHead, adminShell, closedPage } from "./admin-shell.js";
import { escapeHtml as h } from "./html.js";
import { modes, relations } from "./club-library-view.js";
import { editionTools, kindNames } from "./tools.js";

const tags = {
  skill: "Скиллы",
  pipeline: "Пайплайны",
  tool: "Программы",
  template: "Файлы для агента",
  bundle: "Комплекты",
};
/** What members will see in the section: how many of each kind, Home and former addresses. */
function section(bundle: ClubBundle) {
  const { showcase, components } = bundle;
  const titles = new Map(components.map((c) => [c.id, c.title]));
  const names = (ids: string[]) =>
    ids.map((id) => h(titles.get(id) ?? id)).join(", ");
  if (!showcase) {
    const plain = editionTools(bundle).tools.filter(
      (t) => t.kind === "other" && t.target && "componentId" in t.target,
    );
    return plain.length
      ? `<p>Вид не определён – ${plain.map((t) => h(t.title)).join(", ")}. Участники видят их в списке «Ещё».</p>`
      : "";
  }
  const kinds = Object.entries(kindNames).flatMap(([kind, { many }]) => {
    const count = showcase.entries.filter((e) => e.kind === kind).length;
    return count ? [`${many} – ${count}`] : [];
  });
  const { home } = showcase.featured ?? {};
  return `<p>В разделе «Инструменты»: ${kinds.join(", ")}.${home ? ` На главной: ${names(home)}.` : ""}${showcase.retired?.length ? ` Прежних адресов с объяснением – ${showcase.retired.length}.` : ""}</p>`;
}
function preview(bundle: ClubBundle, active: string | null, revision: number) {
  const current = active === bundle.version;
  const parts = bundle.components
    .map(
      (c) => `<details class="card">
 <summary>${h(c.title)} · ${c.version} · файлов ${c.files.length}</summary>
 <div class="adm-stack adm-after"><small>${c.id}${c.id === bundle.introComponentId ? " · Вводный компонент" : c.id === bundle.guideComponentId ? " · Памятка" : ""}${c.tags?.length ? " · " + c.tags.map((tag) => tags[tag]).join(", ") : ""}</small><p>${h(c.purpose)}</p>${previewOverview(c.overview)}${relations(bundle, c)}
 ${Object.entries(modes)
   .map(
     ([key, title]) =>
       `<details><summary>${title}</summary><p class="cl-text">${h(c.instructions[key as keyof typeof modes])}</p></details>`,
   )
   .join("")}
 <details><summary>Критерии результата</summary>${c.examples.map((s) => `<p class="cl-text">${h(s)}</p>`).join("")}</details>
 ${c.files.map((f) => `<details><summary>${h(f.path)}</summary><small class="mono">SHA-256 · ${f.sha256}</small><pre class="cl-text mono">\n${h(f.data)}</pre></details>`).join("")}</div></details>`,
    )
    .join("");
  return `<section class="adm-stack" data-preview>
 <div class="card adm-stack"><h2 class="h2">${h(bundle.title)} · ${bundle.version}</h2><small>${bundle.id} · Только клуб</small><p>${h(bundle.purpose)}</p>
 <details><summary>Обязательные части и дополнения</summary><div class="adm-stack">${relations(bundle, bundle)}</div></details>
 ${bundle.collections?.map((item) => `<details><summary>Подборка «${h(item.title)}» · ${item.id}</summary><p>${h(item.purpose)}</p>${relations(bundle, { required: item.components, optional: [] })}</details>`).join("") ?? ""}
 ${section(bundle)}
 <p>Компонентов – ${bundle.components.length}, файлов – ${bundle.components.reduce((n, c) => n + c.files.length, 0)}. Проверены состав, связи и контрольные суммы файлов. ${current ? "Эта версия доступна участникам." : active ? "Сейчас доступна версия " + active + ". При выпуске ссылки в уроках перейдут на выбранную версию." : "Комплект ещё не доступен участникам."}</p>
 <form data-switch data-id="${bundle.id}" data-version="${bundle.version}" data-revision="${revision}" data-action="${current ? "hideBundle" : "publishBundle"}">
 <button class="btn ${current ? "sec" : "acc"}">${current ? "Снять с публикации" : "Выпустить версию"}</button><p role="status"></p></form></div>
 ${parts}</section>`;
}
export async function libraryEditor(cookie: string, params: URLSearchParams) {
  async function read(command: LibraryAuthorCommand) {
    const res = await fetch(
      new URL(libraryPath + "/author", process.env.API_URL),
      {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      },
    );
    return res.ok ? parseLibraryReply(command, await res.json()) : null;
  }
  const list = await read({ action: "bundles" });
  if (!list || !("editions" in list))
    return {
      status: 503,
      page: closedPage("Библиотека недоступна", "Обнови страницу."),
    };
  const id = params.get("id"),
    version = params.get("version");
  const request = libraryAuthorCommand.safeParse({
    action: "previewBundle",
    id,
    version,
  });
  const result = request.success ? await read(request.data) : null;
  if (id && (!result || !("bundle" in result)))
    return {
      status: 404,
      page: closedPage("Версия недоступна", "Открой список комплектов."),
    };
  const entries = list.editions
    .map(
      (e) =>
        `<a class="row" href="/author/club-library?id=${e.id}&amp;version=${e.version}" ${e.id === id && e.version === version ? 'aria-current="page"' : ""}><span class="rt"><b class="rtt">${h(e.title)} · ${e.version}</b><span class="rts">${e.id} · ${e.active === e.version ? "Опубликована" : "Сохранена"}</span></span></a>`,
    )
    .join("");
  const title = "Библиотека клуба";
  const upload = `<form id="bundle-upload" class="card adm-form"><label class="field"><span class="flab">Новая версия · JSON до 1 МиБ</span><input type="file" name="bundle" required accept=".json,application/json" class="inp"></label>
 <p class="fine">Сохранённые версии неизменяемы. Публикация – отдельный шаг.</p><button class="btn pri">Проверить и сохранить</button><p role="status"></p></form>`;
  return {
    status: 200,
    page: adminShell({
      title,
      active: "resources",
      scripts: ["/club-library-editor.js"],
      body: `${adminHead(title, '<a class="link" href="/author/materials">К материалам</a>')}
 ${params.has("conflict") ? '<p role="alert">Версия уже занята или публикация изменилась. Список обновлён. Сверь версии комплекта и компонентов.</p>' : ""}
 <div class="adm-after cl-editor">${upload}<div class="rows cl-editions">${entries || '<p class="fine">Здесь появятся проверенные комплекты.</p>'}</div>
 ${result && "bundle" in result ? preview(result.bundle, result.active, result.revision) : '<p class="fine">Выбери версию для просмотра, выпуска или возврата к ней.</p>'}</div>`,
    }),
  };
}
