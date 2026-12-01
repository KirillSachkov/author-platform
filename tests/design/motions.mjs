// Each kind of movement in the prototype, its screen and the action that starts it.
// The design runtime redraws whole screens, so state classes are switched on the drawn elements
// of both sides; the application's own handlers are checked by `starts` in journeys.mjs.
import { appScreen, facts } from "./cases.mjs";

const set =
  (selector, cls, on = true) =>
  (page) =>
    page.evaluate(
      ({ selector, cls, on }) => {
        const element = document.querySelector(selector);
        getComputedStyle(element).transform;
        for (const name of cls.split(" ")) element.classList.toggle(name, on);
        getComputedStyle(element).transform;
      },
      { selector, cls, on },
    );
const restart = (selector, remove, add) => (page) =>
  page.evaluate(
    ({ selector, remove, add }) => {
      const element = document.querySelector(selector);
      element.classList.remove(...remove.split(" "));
      element.offsetWidth;
      element.classList.add(...add.split(" "));
    },
    { selector, remove, add },
  );
export function motions(f) {
  const { ids } = f;
  const lesson = `/courses/${ids.courses.first}/lessons/${ids["Первый дубль"]}`;
  const courseStack = { tab: "courses", stack: [{ s: "course", id: "first" }] };
  const lessonStack = {
    tab: "courses",
    stack: [
      { s: "course", id: "first" },
      { s: "lesson", id: "l5" },
    ],
  };
  const m = (name, action, role, route, design, trigger, more = {}) => ({
    name,
    action,
    role,
    route,
    trigger,
    board: "App",
    prepare: appScreen,
    text: facts(role ?? "guest", f),
    data: { screen: { viewer: role ?? "guest", ...design } },
    width: 390,
    times: [0, 60, 120, 180],
    screenName: more.screenName ?? route,
    ...more,
  });
  const sheet = (page, side) =>
    side === "design"
      ? page.evaluate(() => {
          comp.state.sheet = true;
          draw(false);
          const dev = document.querySelector(".dev");
          dev.style.cssText = "padding:0;border-radius:0;box-shadow:none";
          dev.querySelector(".scr").style.cssText =
            "width:100vw;height:100vh;border-radius:0";
          dev
            .querySelectorAll(
              ".safe,.island,.punch,.lpad > .sk,.lpad > .fig,.lpad > .callout",
            )
            .forEach((n) => n.remove());
          dev.querySelector(".app").classList.remove("s54");
          document.getElementById("root").replaceChildren(dev);
          dev.querySelector(".view").classList.remove("enA", "enB");
        })
      : page.click("[data-open-sheet]");
  return [
    m(
      "enter-forward",
      "переход на экран глубже",
      "member",
      "/courses",
      {
        tab: "courses",
        run: "comp.coursesVals=((o)=>()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v})(comp.coursesVals.bind(comp))",
      },
      restart(".view", "enA enB fwd bwd", "enA fwd"),
      { scope: ".main", times: [0, 55, 110, 165, 219] },
    ),
    m(
      "enter-back",
      "возврат назад",
      "member",
      "/courses",
      {
        tab: "courses",
        run: "comp.coursesVals=((o)=>()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v})(comp.coursesVals.bind(comp))",
      },
      restart(".view", "enA enB fwd bwd", "enA bwd"),
      { scope: ".main", times: [0, 55, 110, 165, 219] },
    ),
    m(
      "enter-section",
      "смена раздела",
      "member",
      "/courses",
      {
        tab: "courses",
        run: "comp.coursesVals=((o)=>()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v})(comp.coursesVals.bind(comp))",
      },
      restart(".view", "enA enB fwd bwd", "enA"),
      { scope: ".main", times: [0, 55, 110, 165, 219] },
    ),
    m(
      "press",
      "нажатие на кнопку",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      async (page) => {
        const box = await page.locator(".v4").first().boundingBox();
        await page.mouse.move(box.x + 40, box.y + 20);
        await page.waitForTimeout(250);
        await page.mouse.down();
      },
      {
        scope: ".v4",
        times: [0, 40, 80, 119],
        clip: { x: 0, y: 200, width: 390, height: 260 },
      },
    ),
    m(
      "hover-card",
      "наведение на карточку курса",
      "member",
      "/courses",
      {
        tab: "courses",
        run: "comp.coursesVals=((o)=>()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v})(comp.coursesVals.bind(comp))",
      },
      async (page) => {
        const box = await page.locator(".ccard").first().boundingBox();
        await page.mouse.move(box.x + 60, box.y + 60);
      },
      {
        width: 1280,
        height: 800,
        scope: ".ccard",
        times: [0, 80, 170, 260, 349],
        clip: { x: 300, y: 120, width: 420, height: 420 },
      },
    ),
    m(
      "hover-row",
      "наведение на кнопку «Продолжить»",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      async (page) => {
        await page.locator(".v4").first().hover();
        await page.waitForTimeout(200);
        await page.mouse.move(5, 795);
      },
      {
        width: 1280,
        height: 800,
        scope: ".nothing-moves",
        times: [0],
        clip: { x: 900, y: 60, width: 380, height: 260 },
        still: true,
      },
    ),
    m(
      "announcement-hide",
      "закрытие объявления",
      "learner",
      "/",
      { tab: "home" },
      set(".anDc:nth-child(2)", "out"),
      {
        scope: ".anDc:nth-child(2)",
        times: [0, 70, 140, 219],
        clip: { x: 0, y: 0, width: 390, height: 844 },
      },
    ),
    m(
      "sheet-open",
      "открытие программы в уроке",
      "learner",
      lesson,
      lessonStack,
      sheet,
      { scope: ".scrim,.sheet", times: [0, 70, 140, 210, 279] },
    ),
    m(
      "sheet-close",
      "закрытие программы в уроке",
      "learner",
      lesson,
      lessonStack,
      async (page, side) => {
        await sheet(page, side);
        await page.waitForTimeout(400);
        await page.evaluate(() =>
          document
            .querySelectorAll(".scrim:not([hidden]),.sheet:not([hidden])")
            .forEach((n) => n.classList.add("out")),
        );
      },
      { scope: ".scrim,.sheet", times: [0, 60, 120, 189] },
    ),
    m(
      "toast",
      "уведомление о действии",
      "learner",
      lesson,
      lessonStack,
      (page, side) =>
        side === "design"
          ? page.evaluate(() => {
              const t = document.createElement("div");
              t.className = "toast";
              t.textContent = "Сохранено · на Главной в «Мои материалы»";
              document.querySelector(".app").append(t);
            })
          : page.evaluate(() =>
              document.dispatchEvent(
                new CustomEvent("cabinet-toast", {
                  detail: "Сохранено · на Главной в «Мои материалы»",
                }),
              ),
            ),
      {
        scope: ".toast",
        times: [0, 100, 208, 1300, 2500],
        clip: { x: 0, y: 600, width: 390, height: 244 },
      },
    ),
    m(
      "module-open",
      "раскрытие модуля",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      (page) =>
        page.evaluate(() => {
          const list = document.querySelector(".mlist:not([hidden])");
          list.style.animationName = "none";
          list.offsetWidth;
          list.style.animationName = "";
        }),
      {
        scope: ".mlist:not([hidden])",
        times: [0, 70, 140, 199],
        clip: { x: 0, y: 440, width: 390, height: 404 },
      },
    ),
    m(
      "chevron",
      "поворот стрелки модуля",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      set(".cm .mhead .chev:not(.open)", "open"),
      {
        scope: ".cm",
        times: [0, 50, 100, 149],
        clip: { x: 0, y: 440, width: 390, height: 404 },
      },
    ),
    m(
      "reminder-ring",
      "включение напоминания",
      "learner",
      "/courses/live",
      { tab: "home", stack: [{ s: "lives" }] },
      set(".livec .bellb:last-child", "on"),
      {
        scope: ".livec .bellb:last-child",
        times: [0, 110, 248, 385, 549],
        clip: { x: 0, y: 60, width: 390, height: 220 },
      },
    ),
    m(
      "save-pop",
      "сохранение материала",
      "learner",
      `/lessons/${ids.car}`,
      { tab: "materials", stack: [{ s: "mat", id: "car" }] },
      async (page, side) => {
        if (side === "design")
          await page.evaluate(() => {
            document.querySelector(".savebtn svg").style.fill = "currentColor";
          });
        await set(".savebtn", "on")(page);
      },
      {
        scope: ".savebtn",
        times: [0, 100, 200, 299],
        clip: { x: 0, y: 60, width: 390, height: 200 },
      },
    ),
    m(
      "progress-bar",
      "изменение прогресса",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      (page) =>
        page.evaluate(() => {
          const bar = document.querySelector(".ca .bar > span");
          getComputedStyle(bar).width;
          bar.style.width = "80%";
          getComputedStyle(bar).width;
        }),
      {
        scope: ".ca .bar",
        times: [0, 125, 250, 375, 499],
        clip: { x: 0, y: 260, width: 390, height: 60 },
      },
    ),
    m(
      "lesson-bar",
      "прокрутка урока вниз",
      "learner",
      lesson,
      lessonStack,
      set(".lbar", "hid"),
      {
        scope: ".lbar",
        times: [0, 70, 140, 199],
        clip: { x: 0, y: 0, width: 340, height: 120 },
      },
    ),
    m(
      "skeleton",
      "медленная загрузка экрана",
      "learner",
      "/",
      { tab: "home" },
      (page, side) =>
        side === "design"
          ? page.evaluate(() => {
              const s = document.createElement("div");
              s.className = "skel";
              s.innerHTML =
                '<i style="height: 34px; width: 46%"></i><i style="height: 190px"></i><div class="skrow"><i style="height: 14px; flex: 1"></i><i style="height: 14px; width: 30%"></i></div><i style="height: 14px; width: 80%"></i><i style="height: 130px"></i><i style="height: 130px"></i>';
              document.querySelector(".main").append(s);
              document.querySelector(".scroll").style.visibility = "hidden";
            })
          : page.evaluate(() => {
              document.querySelector("[data-skeleton]").hidden = false;
            }),
      {
        scope: ".skel",
        times: [0, 300, 600, 900],
        clip: { x: 0, y: 0, width: 390, height: 740 },
      },
    ),
    m(
      "switch",
      "переключатель уведомлений",
      "member",
      "/account",
      { tab: "home", stack: [{ s: "profile" }] },
      (page) =>
        page.evaluate(() => {
          const s = document.querySelector(".sw");
          s.classList.toggle("on");
          getComputedStyle(s.firstElementChild).left;
        }),
      {
        scope: ".sw",
        times: [0, 50, 100, 149],
        clip: { x: 0, y: 0, width: 390, height: 844 },
      },
    ),
    m(
      "wait-ring",
      "ожидание оплаты",
      "learner",
      "/",
      { tab: "home" },
      (page) =>
        page.evaluate(() => {
          const r = document.createElement("span");
          r.id = "probe";
          r.className = "pring wait";
          document.querySelector(".page").prepend(r);
        }),
      {
        scope: "#probe",
        times: [0, 600, 1200, 1800],
        clip: { x: 0, y: 0, width: 200, height: 160 },
      },
    ),
    m(
      "check-ring",
      "проверка оплаты",
      "learner",
      "/",
      { tab: "home" },
      (page) =>
        page.evaluate(() => {
          const r = document.createElement("span");
          r.id = "probe";
          r.className = "pring spin";
          document.querySelector(".page").prepend(r);
        }),
      {
        scope: "#probe",
        times: [0, 275, 550, 825],
        clip: { x: 0, y: 0, width: 200, height: 160 },
      },
    ),
    m(
      "paid-ring",
      "оплата прошла",
      "learner",
      "/",
      { tab: "home" },
      (page) =>
        page.evaluate(() => {
          const r = document.createElement("span");
          r.id = "probe";
          r.className = "pring okr";
          r.innerHTML =
            '<svg class="i" width="40" height="40" viewBox="0 0 24 24" style="stroke-width: 2.6"><path class="okp" d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';
          document.querySelector(".page").prepend(r);
        }),
      {
        scope: "#probe",
        times: [0, 150, 300, 449, 649],
        clip: { x: 0, y: 0, width: 200, height: 160 },
      },
    ),
    m(
      "pay-steps",
      "шаг оплаты в работе",
      "learner",
      "/",
      { tab: "home" },
      (page) =>
        page.evaluate(() => {
          const r = document.createElement("div");
          r.id = "probe";
          r.className = "pstp";
          r.innerHTML =
            '<span class="done"></span><span class="cur run"></span><span></span>';
          document.querySelector(".page").prepend(r);
        }),
      {
        scope: "#probe",
        times: [0, 325, 650, 975],
        clip: { x: 0, y: 0, width: 390, height: 60 },
      },
    ),
    m(
      "pay-busy",
      "кнопка оплаты в работе",
      "learner",
      "/",
      { tab: "home" },
      (page) =>
        page.evaluate(() => {
          const r = document.createElement("button");
          r.id = "probe";
          r.className = "v4 busy";
          r.innerHTML = '<span class="pspin"></span>Открываем оплату';
          document.querySelector(".page").prepend(r);
        }),
      {
        scope: "#probe",
        times: [0, 225, 450, 675],
        clip: { x: 0, y: 0, width: 390, height: 100 },
      },
    ),
  ];
}
