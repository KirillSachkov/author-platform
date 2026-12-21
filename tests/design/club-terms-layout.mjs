import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// The subscription fixture includes the first course in its purchase history.
// Preserve the original terms board and use the pinned cover in its supplement.
const layouts = JSON.parse(
  readFileSync(new URL("./accepted-layouts.json", import.meta.url)),
);
const thumbnail = execFileSync(
  "git",
  [
    "show",
    layouts.catalogue.revision +
      ":design/canvas/project/catalogue/cover-first.svg",
  ],
  { encoding: "utf8" },
);

// Proposed content for #159 on the pinned sale board. This file is independent
// of the web bundle, the API response and the rendered application. The original
// comparison is saved alongside the proposed one at every viewport.
export async function clubLayout(page, screen, data) {
  if (new URL(page.url()).origin !== process.env.DESIGN_ACCEPTED_WEB)
    throw Error("A supplemental layout belongs only on the reference");
  await page.evaluate(
    ({ screen, date, charge, thumbnail }) => {
      const details = (label) =>
        `<details style="text-align:left;min-width:0;overflow-wrap:anywhere">
          <summary style="list-style:revert;padding-block:10px;color:var(--fg);font-size:15px;font-weight:600">${label}</summary>
       </details>`;
      if (screen === "club-subscription") {
        const course = document.querySelector('a[href^="/courses/"] .thumb');
        if (!course) throw Error("Missing purchased course");
        course.innerHTML = thumbnail;
        document
          .querySelector("#renewal-state")
          .closest(".rows")
          .insertAdjacentHTML(
            "afterend",
            details("Запретить списания с карты"),
          );
        return;
      }
      const panel =
        "display:grid;gap:12px;width:100%;min-width:0;overflow-wrap:anywhere;text-align:left;color:var(--mfg);font-size:14px;line-height:1.45";
      if (screen === "pay-ok-club") {
        document
          .querySelector(".pstat.pokw")
          .insertAdjacentHTML(
            "afterend",
            `<section style="${panel};margin-top:16px">${details("Условия заказа · Редакция 1")}</section>`,
          );
        return;
      }
      if (screen !== "pay-form-club") throw Error("Unexpected payment board");
      const form = document.querySelector("form.pform");
      const field = form.querySelector("label.field");
      const label = field.querySelector(".flab");
      if (
        label.textContent !== "Почта" ||
        !field.querySelector("input[readonly]")
      )
        throw Error("Unexpected accepted checkout field");
      label.textContent = "Почта или телефон для чека";
      field.querySelector("input").readOnly = false;
      field.insertAdjacentHTML(
        "beforeend",
        '<span class="fine">Только для чека. Вход и рассылки не изменятся.</span>',
      );
      const pay = form.querySelector("button.v4");
      const dates = pay.nextElementSibling;
      const implicit = dates.nextElementSibling;
      if (
        !dates.textContent.startsWith(
          "При оплате сегодня клуб будет доступен до ",
        ) ||
        implicit.textContent !== "Оплачивая, ты принимаешь оферту"
      )
        throw Error("Unexpected accepted offer text");
      // Edition 1 moves the duration ahead of payment and requires a separate action.
      dates.remove();
      implicit.remove();
      const link = (section, text) =>
        `<a href="/club-terms/1#${section}" class="link" style="display:inline;min-height:0;text-decoration:underline;white-space:normal">${text}</a>`;
      pay.insertAdjacentHTML(
        "beforebegin",
        `<section style="${panel}">
      <div><b style="color:var(--fg)">К оплате · ${charge}</b><p style="margin:0">6 месяцев · Библиотека и практикум</p><p style="margin:0">При оплате сегодня клуб будет доступен до ${date} (мск).</p></div>
      <p style="margin:0">Для участия в беседе нужен Telegram. Доступ участника без передачи другому лицу</p>
      <p style="margin:0">Редакция 1 · ${link("seller", "Продавец")} · ${link("refund", "Возврат")}</p>
      <label class="pcons" style="font-size:14px;color:var(--fg)"><input type="checkbox" required><span>Принимаю ${link("offer", "оферту клуба")}</span></label>
    </section>`,
      );
    },
    { screen, thumbnail, ...data },
  );
}
