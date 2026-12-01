// What is compared: a design screen with its state, and the product route showing the same content.
// `prepare` runs inside the design page. It sets the prototype's own state and synthetic values.
export function appScreen({ width, theme, data }) {
  const comp = window.comp;
  const device =
    width < 700
      ? [320, 360, 390, 430].find((w) => w >= width) ?? 430
      : width < 1200
        ? width >= 1000 ? 1024 : width === 844 ? 844 : 768
        : width >= 1800 ? 1920 : width >= 1400 ? 1440 : 1280;
  if (!comp._patched) {
    comp._patched = true;
    const D = comp.D();
    const K = D.C;
    K.first.meta = "4 модуля · 14 уроков";
    K.sound.meta = "9 уроков";
    K.light.meta = "7 уроков";
    for (const l of Object.values(D.L)) if (l.kind === "video") l.dur = "10:00";
    for (const s of Object.values(D.S)) if (s.kind === "video") s.dur = "58:10";
    D.CUPD = {};
    for (const c of Object.values(D.COLS)) c.upd = "";
    (window.patch ?? (() => {}))(comp);
  }
  const screen = data.screen;
  comp.state = comp.fresh(screen.viewer, null);
  Object.assign(comp.state, {
    device: String(device),
    theme,
    tab: screen.tab ?? "home",
    stacks: screen.stack ? { [screen.tab ?? "home"]: screen.stack } : {},
    ...(screen.state ?? {}),
  });
  if (screen.run) new Function("comp", screen.run)(comp);
  draw(false);
  const dev = document.querySelector(".dev");
  const root = document.getElementById("root");
  root.replaceChildren(dev);
  Object.assign(document.body.style, { background: "none", margin: "0" });
  dev.style.cssText = "padding:0;border-radius:0;box-shadow:none";
  const scr = dev.querySelector(".scr");
  scr.style.cssText = `width:100vw;height:100vh;border-radius:0`;
  dev.querySelectorAll(".safe,.island,.punch").forEach((n) => n.remove());
  const app = dev.querySelector(".app");
  app.classList.remove("s54", "s32", "s24");
  const scroll = dev.querySelector(".scroll");
  const main = dev.querySelector(".main");
  const extra = scr.clientHeight - main.clientHeight;
  return { height: Math.ceil(scroll.querySelector(".view").getBoundingClientRect().height) + extra };
}
const phones = [320, 360, 390, 430];
const tablets = [768, 844, 1024];
const desktops = [1280, 1440, 1920];
const everywhere = [...phones, ...tablets, ...desktops];
const main = [360, 390, 768, 1280, 1440, 1920];
const letter = (role) => [
  [">А<sc-if", `>${role[0].toUpperCase()}<sc-if`],
  ["student@example.com", `${role}@example.test`],
];
export function cases(f) {
  const { ids } = f;
  const course = (key, query = "?published=1") => `/courses/${ids.courses[key]}${query}`;
  const lesson = (key, title) => `/courses/${ids.courses[key]}/lessons/${ids[title]}`;
  const screen = (name, role, viewer, route, design, more = {}) => ({
    name, role, route, board: "App", prepare: appScreen, widths: main, text: letter(role ?? "guest"),
    data: { screen: { viewer, ...design } }, ...more,
  });
  return [
    screen("courses-member", "member", "member", "/courses", { tab: "courses", run: "const o=comp.coursesVals.bind(comp);comp.coursesVals=()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v}" }, { widths: everywhere }),
    screen("course-first", "learner", "learner", course("first"), { tab: "courses", stack: [{ s: "course", id: "first" }] }, { widths: everywhere }),
    screen("course-materials", "learner", "learner", course("first") + "&tab=materials", { tab: "courses", stack: [{ s: "course", id: "first" }], state: { cseg: { first: "mats" } } }),
    screen("lesson-video", "learner", "learner", lesson("first", "Первый дубль"), { tab: "courses", stack: [{ s: "course", id: "first" }, { s: "lesson", id: "l5" }] }, { widths: everywhere }),
    screen("home-member", "member", "member", "/", { tab: "home" }, { widths: everywhere }),
    screen("home-learner", "learner", "learner", "/", { tab: "home" }, { widths: everywhere }),
    screen("home-bought", "bought", "bought", "/", { tab: "home" }),
    screen("knowledge-member", "member", "member", "/courses/library", { tab: "materials" }, { widths: everywhere }),
    screen("lives-member", "member", "member", "/courses/live", { tab: "home", stack: [{ s: "lives" }] }),
    screen("navigator-member", "member", "member", "/club/navigation", { tab: "home", stack: [{ s: "nav" }] }),
    screen("collection", "member", "member", `/club/collections/${ids.collections[0]}`, { tab: "materials", stack: [{ s: "col", id: "mics" }] }),
    screen("material-text", "member", "member", `/lessons/${ids.guide}`, { tab: "materials", stack: [{ s: "mat", id: "guide" }] }),
    screen("material-file", "member", "member", `/lessons/${ids.plan}`, { tab: "materials", stack: [{ s: "mat", id: "plan" }] }),
    screen("profile-member", "member", "member", "/account", { tab: "home", stack: [{ s: "profile" }] }),
    screen("sign-in", null, "guest", "/", { tab: "home", stack: [{ s: "signin" }] }),
  ];
}
