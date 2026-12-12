const form = document.querySelector<HTMLFormElement>("#manual-views");
form?.addEventListener("submit", (e) => {
  e.preventDefault();
  saveViews(form).catch(() => {
    form.querySelector("output")!.textContent =
      "Проверь соединение и повтори ввод.";
  });
});
async function saveViews(form: HTMLFormElement) {
  const data = new FormData(form);
  const status = form.querySelector("output")!;
  status.textContent = "Сохраняю…";

  const result = await fetch("/api/v1/events/views", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: data.get("source"),
      views: Number(data.get("views")),
    }),
  });
  if (result.ok) {
    location.reload();
    return;
  }
  status.textContent =
    result.status === 400
      ? "Проверь метку источника и число просмотров."
      : "Не удалось сохранить просмотры.";
}
export {};
