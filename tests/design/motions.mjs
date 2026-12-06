// Each kind of movement in the prototype, its screen and the action that starts it.
// Where a click, a scroll, a press or a server's answer starts the movement, the application
// is moved by that action. Entering a screen, closing a sheet, the loading skeleton and the
// endless payment parts are started again on the drawn element of both sides: the moment they
// start is checked by the steps at the end of motion.mjs and by the journeys.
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
// `design` draws the state; `application` is the reader's action.
const both = (design, application) => (page, side) =>
  side === "design" ? design(page) : application(page);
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
          // A late scroll event would draw the screen again and restart its movement.
          comp.setState = () => {};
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
      : page.click('[data-open-sheet="programme-sheet"]');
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
      both(set(".anDc:nth-child(2)", "out"), (page) =>
        page.evaluate(() => {
          // The card leaves the page after its animation; here it is held for the photographs.
          window.setTimeout = () => 0;
          document.querySelector(".anDc:nth-child(2) .anx").click();
        }),
      ),
      {
        scope: ".anDc:nth-child(2)",
        times: [0, 70, 140, 219],
        height: 1300,
        clipTo: ".anw",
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
      both(
        (page) =>
          page.evaluate(() => {
            const list = document.querySelector(".cm .mlist");
            list.style.animationName = "none";
            list.offsetWidth;
            list.style.animationName = "";
          }),
        async (page) => {
          await page.click('.cm .mhead[aria-expanded="true"]');
          await page.mouse.move(5, 5);
          await page.waitForTimeout(250);
          await page.evaluate(() =>
            document.querySelector(".cm .mod:has(.mhead .here) .mhead").click(),
          );
        },
      ),
      {
        scope: ".cm .mlist",
        height: 1500,
        times: [0, 70, 140, 199],
        clipTo: ".cm .mlist:not([hidden])",
      },
    ),
    m(
      "chevron",
      "поворот стрелки модуля",
      "learner",
      `/courses/${ids.courses.first}?published=1`,
      courseStack,
      both(set(".cm .mhead .chev:not(.open)", "open"), (page) =>
        page.evaluate(() =>
          document.querySelector('.cm .mhead[aria-expanded="false"]').click(),
        ),
      ),
      {
        scope: ".cm .chev",
        times: [0, 50, 100, 149],
        clipTo: ".cm .mhead .chev",
      },
    ),
    m(
      "reminder-ring",
      "включение напоминания",
      "learner",
      "/courses/live",
      { tab: "home", stack: [{ s: "lives" }] },
      both(set(".livec .bellb:last-child", "on"), async (page) => {
        await page.evaluate(() =>
          document.querySelector("[data-reminder]").click(),
        );
        await page.waitForSelector("[data-reminder].on");
      }),
      {
        scope: ".livec .bellb:last-child svg",
        times: [0, 110, 248, 385, 549],
        clipTo: ".livec .bellb:last-child svg",
        after: async (page) => {
          await page.evaluate(() =>
            document.querySelector("[data-reminder]").click(),
          );
          await page.waitForSelector("[data-reminder]:not(.on)");
        },
      },
    ),
    m(
      "save-pop",
      "сохранение материала",
      "learner",
      `/lessons/${ids.car}`,
      { tab: "materials", stack: [{ s: "mat", id: "car" }] },
      both(
        async (page) => {
          await page.evaluate(() => {
            document.querySelector(".savebtn svg").style.fill = "currentColor";
          });
          await set(".savebtn", "on")(page);
        },
        async (page) => {
          await page.evaluate(() => document.querySelector(".savebtn").click());
          await page.waitForSelector(".savebtn.on");
        },
      ),
      {
        scope: ".savebtn svg",
        times: [0, 100, 200, 299],
        clipTo: ".savebtn svg",
        after: async (page) => {
          await page.evaluate(() => document.querySelector(".savebtn").click());
          await page.waitForSelector(".savebtn:not(.on)");
        },
      },
    ),
    m(
      "progress-bar",
      "отметка урока меняет прогресс",
      "learner",
      `/courses/${ids.courses.first}/lessons/${ids["Звук за 10 минут"]}`,
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l6" },
        ],
      },
      both(
        (page) =>
          page.evaluate(() => {
            const bar = document.querySelector(".pch .bar > span");
            getComputedStyle(bar).width;
            bar.style.width = "50%";
            getComputedStyle(bar).width;
          }),
        async (page) => {
          await page.evaluate(() =>
            document.querySelector("[data-completed]").click(),
          );
          await page.waitForFunction(
            () =>
              document.querySelector(".pch .bar > span").style.width === "50%",
          );
        },
      ),
      {
        width: 1280,
        height: 800,
        scope: ".pch .bar",
        times: [0, 125, 250, 375, 499],
        clipTo: ".pch .bar",
        after: async (page) => {
          await page.evaluate(() =>
            document.querySelector("[data-completed]").click(),
          );
          await page.waitForFunction(
            () =>
              document.querySelector(".pch .bar > span").style.width === "43%",
          );
        },
      },
    ),
    m(
      "lesson-bar",
      "прокрутка урока вниз",
      "learner",
      lesson,
      lessonStack,
      both(
        async (page) => {
          await page.evaluate(() => {
            document.querySelector(".view").style.visibility = "hidden";
          });
          await set(".lbar", "hid")(page);
        },
        (page) =>
          page.evaluate(() => {
            const workspace = document.querySelector(".main > .view");
            workspace.style.visibility = "hidden";
            workspace.firstElementChild.style.minHeight = "3000px";
            workspace.scrollTo(0, 120);
            return new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            );
          }),
      ),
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
      both(
        (page) =>
          page.evaluate(() => {
            const s = document.querySelector(".sw");
            s.classList.toggle("on");
            getComputedStyle(s.firstElementChild).left;
          }),
        async (page) => {
          await page.waitForSelector(".sw:not([disabled])");
          const on = await page.getAttribute(".sw", "class");
          await page.evaluate(() => document.querySelector(".sw").click());
          await page.waitForFunction(
            (was) => document.querySelector(".sw").className !== was,
            on,
          );
        },
      ),
      {
        scope: ".sw > span",
        times: [0, 50, 100, 149],
        clipTo: ".sw",
        after: async (page) => {
          await page.evaluate(() => document.querySelector(".sw").click());
          await page.waitForSelector(".sw.on");
        },
      },
    ),
    ...payments(f, m),
  ];
}
function payments({ orders, offers }, m) {
  if (!orders) return [];
  const design = (id, st) => ({
    tab: "home",
    stack: [{ s: "pay", id }],
    state: {
      pay: {
        id,
        st,
        period: "m",
        email: "new@example.test",
        err: "",
        code: "",
      },
    },
  });
  // An endless or finished movement of a drawn part starts again when the part is drawn again.
  const redraw = (selector) => (page) =>
    page.evaluate((selector) => {
      const part = document.querySelector(selector);
      part.replaceWith(part.cloneNode(true));
    }, selector);
  return [
    m(
      "wait-ring",
      "ожидание оплаты",
      "new",
      "/orders/" + orders.awaiting,
      design("first", "wait"),
      redraw(".pring"),
      { scope: ".pring", times: [0, 600, 1200, 1800], clipTo: ".pring" },
    ),
    m(
      "check-ring",
      "проверка оплаты",
      "new",
      "/orders/" + orders.unknown,
      design("first", "check"),
      redraw(".pring"),
      { scope: ".pring", times: [0, 275, 550, 825], clipTo: ".pring" },
    ),
    m(
      "pay-steps",
      "шаг оплаты в работе",
      "new",
      "/orders/" + orders.awaiting,
      design("first", "wait"),
      redraw(".pstp"),
      { scope: ".pstp", times: [0, 325, 650, 975], clipTo: ".pstp" },
    ),
    m(
      "paid-ring",
      "оплата прошла",
      "joined",
      "/orders/" + orders.clubIssued,
      design("club", "ok"),
      redraw(".pring"),
      { scope: ".pring", times: [0, 150, 300, 449, 649], clipTo: ".pring" },
    ),
    m(
      "pay-busy",
      "открытие оплаты",
      "new",
      "/offers/" + offers.first,
      design("first", "opening"),
      both(
        async () => {},
        async (page) => {
          await page.route(
            "**/api/v1/commerce/**",
            () => new Promise(() => {}),
          );
          await page.check("[name=purchaseAcceptance]");
          await page.evaluate(() =>
            document.querySelector(".pform .v4").click(),
          );
          await page.waitForSelector(".v4.busy");
        },
      ),
      { scope: ".pspin", times: [0, 225, 450, 675], clipTo: ".pform .v4" },
    ),
  ];
}
