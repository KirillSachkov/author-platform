import type { WorkshopView } from "../../packages/contracts/workshop.js";
import { workshopContent, workshopEditor } from "./workshop-content.js";
const owner = location.pathname === "/author/workshop";
const token = owner
  ? undefined
  : (new URLSearchParams(location.hash.slice(1)).get("token") ?? undefined);
if (token) history.replaceState(null, "", location.pathname);
let busy = false;
const content = document.getElementById("workshop");
const status = document.getElementById("workshop-status");
if (!content || !status) throw new Error("Missing workshop");
async function request(action: string, fields: Record<string, unknown> = {}) {
  const response = await fetch("/api/v1/workshop", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...fields, token }),
  });
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? "Набор изменился или действие пока недоступно. Обнови расписание."
        : response.status === 400
          ? "Проверь поля формы и адреса ссылок."
          : response.status === 401
            ? "Войди снова или открой новую ссылку из бота."
            : "Не удалось выполнить действие. Повтори позже.",
    );
  return (await response.json()) as unknown;
}
function submit(button?: HTMLButtonElement) {
  if (!content || !status || busy) return;
  busy = true;
  status.textContent = "";
  const run = async () => {
    if (button?.form) {
      const form = button.form;
      const data = new FormData(form);
      const text = (key: string) => {
        const value = data.get(key);
        return typeof value === "string" ? value : "";
      };
      const action = button.value;
      const slug = form.dataset.slug;
      const version = Number(form.dataset.version);
      const prefs = {
        notices: data.has("notices"),
        marketing: data.has("marketing"),
        emailBackup: data.has("emailBackup"),
      };
      const times = () => ({
        startsAt: new Date(text("startsAt")).toISOString(),
        endsAt: new Date(text("endsAt")).toISOString(),
      });
      switch (action) {
        case "wait":
          await request(action, prefs);
          break;
        case "leave":
          await request(action);
          break;
        case "register":
          await request(action, { slug, choice: text("choice"), ...prefs });
          break;
        case "schedule":
          await request(action, {
            slug: text("slug"),
            ...times(),
            title: text("title"),
            liveUrl: text("liveUrl"),
            offerId: text("offerId"),
            windowHours: Number(text("windowHours")),
          });
          break;
        case "reschedule":
          await request(action, { slug, version, ...times() });
          break;
        case "record":
          await request(action, {
            slug,
            version,
            replayUrl: text("replayUrl"),
          });
          break;
        default: {
          const { url } = (await request("open", { slug, target: action })) as {
            url: string;
          };
          if (!/^https:\/\//.test(url) && !/^\/offers\/[a-f0-9-]+$/i.test(url))
            throw new Error("Ссылка недоступна.");
          location.assign(url);
          return;
        }
      }
    }
    const view = (await request("list")) as WorkshopView;
    content.innerHTML = owner ? workshopEditor(view) : workshopContent(view);
    status.textContent =
      token && view.identity === "guest"
        ? "Ссылка устарела. Запроси новую в боте."
        : button
          ? "Сохранено."
          : "";
  };
  run()
    .catch((error: unknown) => {
      status.textContent =
        error instanceof Error ? error.message : "Попробуй снова.";
      status.focus();
    })
    .finally(() => {
      busy = false;
    });
}
content.addEventListener("submit", (event) => {
  event.preventDefault();
  if (
    event instanceof SubmitEvent &&
    event.submitter instanceof HTMLButtonElement
  )
    submit(event.submitter);
});
document.getElementById("refresh")?.addEventListener("click", () => submit());
submit();
