import {
  libraryEditionBytes,
  libraryPath,
  libraryAuthorCommand,
  parseLibraryReply,
  privacyRefusal,
} from "../../packages/contracts/club-library.js";

/** The server names each place and never repeats what it found there. */
async function personalPlaces(res: Response) {
  const refusal = privacyRefusal.safeParse(
    await res
      .clone()
      .json()
      .catch(() => null),
  );
  return refusal.success
    ? "В комплекте есть личные данные. Убери их и собери версию заново:\n" +
        refusal.data.places.map((p) => `– ${p.place}: ${p.kind}`).join("\n")
    : undefined;
}
async function submit(form: HTMLFormElement) {
  const { id, version, action, revision } = form.dataset;
  const file = new FormData(form).get("bundle");
  let bundle: unknown;
  if (file instanceof File) {
    if (file.size > libraryEditionBytes)
      throw new Error("Выбери JSON до 1 МиБ.");
    try {
      bundle = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await file.arrayBuffer(),
        ),
      );
    } catch {
      throw new Error("Нужен файл JSON в кодировке UTF-8.");
    }
  }
  const input = libraryAuthorCommand.safeParse(
    action
      ? { action, id, version, expectedRevision: Number(revision) }
      : { action: "uploadBundle", bundle },
  );
  if (!input.success) {
    const issue = input.error.issues[0];
    throw new Error(
      "Проверь состав, связи, пути и версии. Ошибка в поле «" +
        (issue?.path.join(".") || "комплект") +
        "».",
    );
  }
  const res = await fetch(libraryPath + "/author", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input.data),
    redirect: "error",
  });
  if (res.status === 409) {
    location.assign("/author/club-library?conflict=1");
    return;
  }
  if (!res.ok)
    throw new Error(
      (await personalPlaces(res)) ??
        (res.status === 400
          ? "Проверь контрольные суммы файлов и состав комплекта."
          : "Не удалось сохранить. Обнови страницу и проверь доступ."),
    );
  const row = parseLibraryReply(input.data, await res.json());
  if ("id" in row)
    location.assign(
      "/author/club-library?id=" + row.id + "&version=" + row.version,
    );
}
for (const form of document.querySelectorAll<HTMLFormElement>(
  "#bundle-upload,[data-switch]",
)) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button")!,
      note = form.querySelector<HTMLElement>('[role="status"]')!;
    button.disabled = true;
    note.textContent = "Проверяем…";
    void submit(form).catch((error: unknown) => {
      note.textContent =
        error instanceof Error ? error.message : "Не удалось сохранить.";
      button.disabled = false;
    });
  });
}
