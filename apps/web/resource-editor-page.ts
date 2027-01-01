import { previewOverview } from "./resource-overview.js";
import {
  agentText,
  resourceTopics,
  resourceTypes,
  resourceWorkspace,
} from "../../packages/contracts/resources.js";
import { adminHead, adminShell, closedPage } from "./admin-shell.js";
import { escapeHtml as h } from "./html.js";
import {
  kindNames,
  listed,
  resourceLabel,
  resourceTypeLabel,
  resourceToolKind,
} from "./tools.js";

/** The types stand under the kind that the members will see. */
function typeOptions(chosen: (typeof resourceTypes)[number]) {
  const option = (type: typeof chosen) =>
    `<option value="${type}"${type === chosen ? " selected" : ""}>${resourceTypeLabel(type)}</option>`;
  return [...listed, "other" as const]
    .map((kind) => {
      const types = resourceTypes.filter((t) => resourceToolKind(t) === kind);
      const label = kind === "other" ? "Вид не определён" : kindNames[kind].one;
      return types.length
        ? `<optgroup label="${label}">${types.map(option).join("")}</optgroup>`
        : "";
    })
    .join("");
}

export async function resourceEditor(cookie: string, id: string | null) {
  const reply = await fetch(
    new URL("/api/v1/courses/resources", process.env.API_URL),
    {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resources" }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!reply.ok) throw new Error("Cannot read resources");
  const { resources } = resourceWorkspace.parse(await reply.json());
  const item = resources.find((r) => r.id === id);
  if (id && !item)
    return {
      status: 404,
      page: closedPage("Инструмент не найден", "Открой список инструментов."),
    };
  const d = item?.draft;
  const published = (r: (typeof resources)[number]) =>
    JSON.stringify(r.draft) === JSON.stringify(r.published);
  const current = item && published(item);
  const o = d?.overview;
  const field = (name: string, label: string, value = "", max = 2048) =>
    `<label class="field"><span class="flab">${label}</span><input class="inp" name="${name}" maxlength="${max}" value="${h(value)}"></label>`;
  const overview = `<details><summary>Обзор и схема</summary><div class="adm-stack">
  <p class="fine">Необязательно. Заполни описание, три блока и подпись. Для ссылок используй общедоступные адреса HTTPS без параметров.</p>
  ${field("summary", "Описание для страницы", o?.summary, 420)}
  <label class="field"><span class="flab">Вид схемы</span><select name="kind" class="inp">${[
    ["flow", "Последовательность"],
    ["hub", "Связи · первый блок в центре"],
    ["layers", "Уровни"],
  ]
    .map(
      ([key, title]) =>
        `<option value="${key}" ${o?.diagram.kind === key ? "selected" : ""}>${title}</option>`,
    )
    .join("")}</select></label>
  ${[0, 1, 2].map((i) => field("node" + i, "Блок " + (i + 1), o?.diagram.nodes[i], 26)).join("")}
  ${field("caption", "Подпись под схемой", o?.diagram.caption, 160)}
  ${field("repository", "Открытый репозиторий", o?.repository)}
  ${field("website", "Сайт", o?.website)}
  ${o ? `<label><input type="checkbox" name="clearOverview"> Удалить обзор</label><b>Сохранённый обзор</b>${previewOverview(o)}` : ""}
  </div></details>`;
  const form = `<form class="card adm-form" id="resource-editor" data-legacy="${d?.type === "Шаблон" && !d.example}" data-id="${item?.id ?? ""}" data-version="${item?.version ?? ""}">
 <h2 class="h2">${item ? (current ? "Опубликовано" : item.published ? "Есть неопубликованные изменения" : "Черновик") : "Новый инструмент"}</h2>
 <label class="field"><span class="flab">Ссылка</span><input class="inp" type="url" name="url" maxlength="2048" placeholder="HTTPS · для файла необязательно" value="${h(d?.url ?? "")}"></label>
 <label class="field"><span class="flab">Название</span><input class="inp" required name="title" maxlength="100" value="${h(d?.title ?? "")}"></label>
 <label class="field"><span class="flab">Краткое описание</span><input class="inp" required name="description" maxlength="280" value="${h(d?.description ?? "")}"></label>
 <label class="field"><span class="flab">Тип</span><select name="type" class="inp">${typeOptions(d?.type ?? "Репозиторий")}</select></label>
 <fieldset class="adm-stack"><legend class="flab">Темы</legend><div class="adm-actions">${resourceTopics.map((t) => `<label class="chip"><input type="checkbox" name="topics" value="${t}" ${d?.topics.includes(t) ? "checked" : ""}> ${t}</label>`).join("")}</div></fieldset>
 <label class="field"><span class="flab">Инструкция для агента</span><textarea rows="4" class="inp" name="instruction" maxlength="4000" placeholder="Необязательное дополнение к стандартной инструкции">${h(d?.instruction ?? "")}</textarea></label>
 <label class="field"><span class="flab">Готовый пример · до 16 000 знаков</span><textarea rows="8" class="inp" name="example" maxlength="16000" placeholder="Вставь полный текст для копирования">\n${h(d?.example ?? "")}</textarea></label>
 <label class="field"><span class="flab">Совет участнику и агенту</span><textarea rows="3" class="inp" name="tip" maxlength="1500" placeholder="Необязательно">${h(d?.tip ?? "")}</textarea></label>
 ${overview}
 ${d ? `<details><summary>Текст для агента в сохранённой версии</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere">${h(agentText(d))}</p></details>` : ""}
 <p class="fine">Опубликованную версию увидят участники клуба и читатели материалов, куда добавлен инструмент, включая гостей открытых материалов.</p>
 <p role="status"></p><div class="adm-actions"><button class="btn pri" type="submit">Сохранить черновик</button>
 ${item && !current ? '<button class="btn acc" type="button" data-publish>Опубликовать</button>' : ""}
 ${item?.published ? '<button class="btn sec" type="button" data-hide>Снять с публикации</button>' : ""}</div></form>`;
  const rows = (list: typeof resources) =>
    `<div class="rows">${list
      .map(
        (r) =>
          `<a class="row" href="/author/resources?id=${r.id}"><span class="rt"><b class="rtt">${h(r.draft.title)}</b><span class="rts">${[...new Set([resourceLabel(r.draft.type), resourceTypeLabel(r.draft.type)])].join(" · ")} · ${r.published ? (published(r) ? "Опубликовано" : "Есть изменения") : "Черновик"}</span></span></a>`,
      )
      .join("")}</div>`;
  const [plain, known] = [true, false].map((other) =>
    resources.filter(
      (r) => (resourceToolKind(r.draft.type) === "other") === other,
    ),
  ) as [typeof resources, typeof resources];
  const entries =
    (plain.length
      ? `<h2 class="h2">Вид не определён · ${plain.length}</h2><p class="fine">Участники видят их в списке «Ещё». Чтобы отнести инструмент к виду, открой его и выбери тип.</p>${rows(plain)}`
      : "") +
    (known.length
      ? `${plain.length ? '<h2 class="h2">По видам</h2>' : ""}${rows(known)}`
      : "");
  return {
    status: 200,
    page: adminShell({
      title: "Инструменты",
      active: "resources",
      scripts: ["/resource-editor.js"],
      body: `${adminHead("Инструменты", '<a class="link" href="/courses/resources">Как видят участники</a>')}<div class="g2" style="margin-top:16px">${form}<div class="adm-stack"><a class="btn sec" href="/author/resources">Добавить инструмент</a>${entries}</div></div>`,
    }),
  };
}
