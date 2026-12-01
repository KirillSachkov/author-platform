// What is compared: a design screen with its state, and the product route showing the same content.
// `prepare` runs inside the design page. It sets the prototype's own state and synthetic values.
export function appScreen({ width, theme, data }) {
  const comp = window.comp;
  const device =
    width < 700
      ? ([320, 360, 390, 430].find((w) => w >= width) ?? 430)
      : width < 1200
        ? width >= 1000
          ? 1024
          : width === 844
            ? 844
            : 768
        : width >= 1800
          ? 1920
          : width >= 1400
            ? 1440
            : 1280;
  if (!comp._patched) {
    comp._patched = true;
    const D = comp.D();
    const K = D.C;
    K.first.meta = "4 модуля · 14 уроков";
    K.sound.meta = "9 уроков";
    K.light.meta = "7 уроков";
    // The platform has lessons and additional materials; a required material counts as a lesson.
    for (const l of Object.values(D.L)) {
      if (l.kind === "material" && !l.optional) l.kind = "text";
      l.body ??= "Первые строки текста — чтобы было понятно, о чём материал.";
      if (l.kind === "video") l.dur = "10:00";
      else l.dur = l.optional ? "Текст · 1 мин чтения" : "1 мин";
    }
    for (const m of Object.values(D.S)) {
      if (m.kind === "video") {
        m.dur = "58:10";
        m.type = "Видео · 58:10";
      }
      if (m.kind === "text") m.type = "Текст · 1 мин";
      m.cover = false;
    }
    D.CUPD = {};
    // Here a session belongs to the club or to one course.
    D.LIVES.lv2.topic = undefined;
    for (const c of Object.values(D.COLS)) c.upd = "";
    D.TOPICS = ["Звук", "Монтаж", "Подготовка", "Публикация"];
    // Topics belong to the club's separate materials.
    comp.gTopic = () => "";
    const ann = comp.annItems.bind(comp);
    comp.annItems = () =>
      ann().map((n) => (n.isTask ? { ...n, kicker: "Объявление" } : n));
    // Only the sections an author publishes; the prototype derives some of its own.
    const out = comp.navOut.bind(comp);
    comp.navOut = (title, sub, secs) => {
      const kept = secs.filter(
        (x) => x.key !== "lives" && x.key !== "comm" && x.key !== "steps",
      );
      const key = kept.find((x) => x.key === "key");
      if (title !== "Навигация" && key)
        key.rows.unshift({ ...key.rows[0], title: "Шаблоны для записи" });
      const tidy = kept.map((x) => ({
        ...x,
        label:
          title === "Навигация"
            ? { how: "Как устроен клуб", path: "Путь", key: "Самое важное" }[
                x.key
              ]
            : x.title,
        rows: x.rows
          .filter((r) => !r.iBook)
          .map((r) => {
            if (r.iPlay)
              return { ...r, iPlay: false, iDoc: true, sub: "Материал" };
            if (r.iDoc) return { ...r, sub: "Материал" };
            if (r.iCol) return { ...r, sub: "Подборка", hasUpd: false };
            return r;
          }),
      }));
      return out(title, sub, tidy);
    };
    const mat = comp.matVals.bind(comp);
    comp.matVals = (t) => {
      const m = mat(t);
      m.related = m.related.filter((r) => !r.sub.startsWith("Из курса"));
      m.hasRelated = m.related.length > 0;
      return m;
    };
    const courseView = comp.courseVals.bind(comp);
    comp.courseVals = (id) => {
      const v = courseView(id);
      if (id !== "first") v.hasAbout = false;
      if (v.topics) v.topics = v.topics.filter((t) => t.label !== "Старт");
      return v;
    };
    // This synthetic course has no author's greeting.
    const about = comp.aboutVals.bind(comp);
    comp.aboutVals = (id) => {
      const v = about(id);
      const rows = v.aboutRows
        .filter((r) => r.title !== "Приветствие автора")
        .map((r) =>
          r.title === "Группа курса"
            ? { ...r, title: "Группа «Первый выпуск»" }
            : r,
        );
      if (id !== "first") return { aboutRows: [] };
      return {
        ...v,
        stepTag: "Шаг 1 из 2",
        aboutRows: rows.map((r) =>
          r.title === "Telegram" ? { ...r, n: "1" } : r,
        ),
        moreText: v.moreText.replace("ещё 3", "ещё 2"),
      };
    };
    const base = comp.homeBase.bind(comp);
    // The free course is not granted to this buyer on either side.
    comp.homeBase = () =>
      base().filter((x) => !(x.isShelf && comp.state.viewer === "bought"));
    const card = comp.navCard.bind(comp);
    comp.navCard = () => {
      const c = card();
      if (c.tiles[1]?.label === "Важное") c.tiles[1].label = "Самое важное";
      return c;
    };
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
  // Grey lines and captions stand for a lesson's text; the compared lesson has its own blocks only.
  dev
    .querySelectorAll(
      ".lpad > .sk, .lpad > .fig, .lpad > .callout, .page > .sk",
    )
    .forEach((n) => n.remove());
  const scroll = dev.querySelector(".scroll");
  const main = dev.querySelector(".main");
  const extra = scr.clientHeight - main.clientHeight;
  return {
    height:
      Math.ceil(scroll.querySelector(".view").getBoundingClientRect().height) +
      extra,
  };
}
const phones = [320, 360, 390, 430];
const tablets = [768, 844, 1024];
const desktops = [1280, 1440, 1920];
const everywhere = [...phones, ...tablets, ...desktops];
const main = [360, 390, 768, 1280, 1440, 1920];
const day = (iso) =>
  new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "long",
  }).format(new Date(iso));
// The same synthetic facts on both sides: the account, dates of this calendar, the source of the file.
export const facts = (role, f) => [
  [">А<sc-if", `>${role[0].toUpperCase()}<sc-if`],
  ["student@example.com", `${role}@example.test`],
  ["до 12 декабря", "до " + day(f.expires)],
  ["До 12 декабря", "До " + day(f.expires)],
  ["'Получен в боте · 24 ноября'", `'Личная выдача · ${day(Date.now())}'`],
  ["'Получен в боте 24 ноября'", `'Личная выдача ${day(Date.now())}'`],
  ["'Получен в боте'", "'Личная выдача'"],
  [" && cid !== 'free' ? ' · не начат'", " ? ' · не начат'"],
  ["pct: p.pos ? 37 : 0", "pct: p.pos ? 42 : 0"],
  ["vpct: resume ? 32 : 0", "vpct: resume ? 37 : 0"],
  ["2 страницы · 180 КБ", "1 КБ"],
  [
    "'bought', 'learner', 'member'].indexOf(v) !== -1) badges",
    "'bought', 'learner', 'member'].indexOf(v) !== -1) badges",
  ],
  [
    "v === 'learner' ? ['task', 'clive'] : []",
    "v === 'learner' || v === 'bought' ? ['task', 'clive'] : []",
  ],
  [
    "[Первые строки текста — чтобы было понятно, о чём материал]",
    "Первые строки текста — чтобы было понятно, о чём материал.",
  ],
];
export function cases(f) {
  const { ids } = f;
  const course = (key, query = "?published=1") =>
    `/courses/${ids.courses[key]}${query}`;
  const lesson = (key, title) =>
    `/courses/${ids.courses[key]}/lessons/${ids[title]}`;
  const screen = (name, role, viewer, route, design, more = {}) => ({
    name,
    role,
    route,
    board: "App",
    prepare: appScreen,
    widths: main,
    text: facts(role ?? "guest", f),
    data: { screen: { viewer, ...design } },
    ...more,
  });
  return [
    screen(
      "courses-member",
      "member",
      "member",
      "/courses",
      {
        tab: "courses",
        run: "const o=comp.coursesVals.bind(comp);comp.coursesVals=()=>{const v=o();v.items=['sound','first','light','free'].map((c)=>comp.courseCard(c));return v}",
      },
      { widths: everywhere },
    ),
    screen(
      "course-first",
      "learner",
      "learner",
      course("first"),
      { tab: "courses", stack: [{ s: "course", id: "first" }] },
      { widths: everywhere },
    ),
    screen(
      "course-materials",
      "learner",
      "learner",
      course("first") + "&tab=materials",
      {
        tab: "courses",
        stack: [{ s: "course", id: "first" }],
        state: { cseg: { first: "mats" } },
      },
    ),
    screen(
      "lesson-video",
      "learner",
      "learner",
      lesson("first", "Первый дубль"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l5" },
        ],
      },
      { widths: everywhere },
    ),
    screen(
      "lesson-video-error",
      "learner",
      "learner",
      lesson("first", "Первый дубль"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l5" },
        ],
        state: { net: "err" },
      },
      { videoFails: true, ready: "[data-video-error]:not([hidden])" },
    ),
    screen(
      "home-member",
      "member",
      "member",
      "/",
      { tab: "home" },
      { widths: everywhere },
    ),
    screen(
      "home-learner",
      "learner",
      "learner",
      "/",
      { tab: "home" },
      { widths: everywhere },
    ),
    screen("home-bought", "bought", "bought", "/", { tab: "home" }),
    screen(
      "knowledge-member",
      "member",
      "member",
      "/courses/library",
      { tab: "materials" },
      { widths: everywhere },
    ),
    screen("lives-member", "member", "member", "/courses/live", {
      tab: "home",
      stack: [{ s: "lives" }],
    }),
    screen("navigator-member", "member", "member", "/club/navigation", {
      tab: "home",
      stack: [{ s: "nav" }],
    }),
    screen(
      "collection",
      "member",
      "member",
      `/club/collections/${ids.collections[0]}`,
      { tab: "materials", stack: [{ s: "col", id: "mics" }] },
    ),
    screen("material-text", "member", "member", `/lessons/${ids.guide}`, {
      tab: "materials",
      stack: [{ s: "mat", id: "guide" }],
    }),
    screen("material-file", "member", "member", `/lessons/${ids.plan}`, {
      tab: "materials",
      stack: [{ s: "mat", id: "plan" }],
    }),
    screen("profile-member", "member", "member", "/account", {
      tab: "home",
      stack: [{ s: "profile" }],
    }),
    screen("courses-mine", "member", "member", "/courses?mine=1", {
      tab: "courses",
      state: { cSeg: "mine" },
    }),
    screen("course-sound", "member", "member", course("sound"), {
      tab: "courses",
      stack: [{ s: "course", id: "sound" }],
    }),
    screen("course-bought", "bought", "bought", course("first"), {
      tab: "courses",
      stack: [{ s: "course", id: "first" }],
      state: { welcome: true },
    }),
    screen(
      "course-lives",
      "learner",
      "learner",
      course("first") + "&tab=lives",
      {
        tab: "courses",
        stack: [{ s: "course", id: "first" }],
        state: { cseg: { first: "lives" } },
      },
    ),
    screen(
      "course-navigator",
      "learner",
      "learner",
      course("first", "/navigation"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "nav", id: "first" },
        ],
      },
    ),
    screen(
      "lesson-text",
      "learner",
      "learner",
      lesson("first", "Звук за 10 минут"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l6" },
        ],
      },
    ),
    screen(
      "lesson-done",
      "learner",
      "learner",
      lesson("first", "Сценарий без бумажки"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l4" },
        ],
      },
    ),
    screen(
      "lesson-sheet",
      "learner",
      "learner",
      lesson("first", "Первый дубль"),
      {
        tab: "courses",
        stack: [
          { s: "course", id: "first" },
          { s: "lesson", id: "l5" },
        ],
        state: { sheet: true },
      },
      {
        widths: [360, 390, 768],
        act: (page) => page.click("[data-open-sheet]"),
      },
    ),
    screen(
      "knowledge-saved",
      "learner",
      "learner",
      "/courses/library?filter=mine",
      { tab: "materials", state: { fSaved: true } },
    ),
    screen(
      "knowledge-topic",
      "member",
      "member",
      "/courses/library?topic=" + encodeURIComponent("Звук"),
      { tab: "materials", state: { mTopic: "Звук" } },
    ),
    screen("knowledge-empty", "member", "member", "/courses/library?q=zzz", {
      tab: "materials",
      state: { q: "zzz" },
    }),
    screen(
      "knowledge-sheet",
      "member",
      "member",
      "/courses/library",
      { tab: "materials", state: { fsheet: true } },
      { act: (page) => page.click("[data-open-sheet]") },
    ),
    // The first steps are those the platform confirms: Telegram and each entitled chat.
    screen("home-joined", "joined", "joined", "/", {
      tab: "home",
      run: "comp.navCard=()=>({isNavCard:true,title:'Первые шаги',hasCount:true,count:'1 из 2',hasNext:true,next:'Дальше: вступи в группу «Клубный чат»',tiles:[{label:'Telegram',iDone:true,cls:'done'},{label:'Клубный чат',iChat:true,cls:'cur'}]});comp.myIds=()=>['sound','light','free'];const r=comp.rowsSec.bind(comp);comp.rowsSec=()=>null",
    }),
    screen("home-lapsed", "lapsed", "lapsed", "/", { tab: "home" }),
    // Nothing is granted to a new reader before the launch (#61): only open materials.
    screen("home-new", "new", "new", "/", {
      tab: "home",
      run: "if(comp._open)return;comp._open=true;const S=comp.D().S;S.review.access=S.montage.access='free';S.review.live=S.montage.live=false;const b=comp.homeBase.bind(comp);comp.homeBase=()=>{const out=b().filter((x)=>!x.isHero);const L=comp.D().L;for(const k of ['first','sound','light','free'].flatMap((c)=>comp.order(c)))if(L[k].kind==='video'||L[k].course==='free')out[0].items.push({...comp.matItem(k,false),lock:false,hasSrc:false,hasDot:false});return out}",
    }),
    screen("lives-learner", "learner", "learner", "/courses/live", {
      tab: "home",
      stack: [{ s: "lives" }],
    }),
    screen("material-video", "member", "member", `/lessons/${ids.car}`, {
      tab: "materials",
      stack: [{ s: "mat", id: "car" }],
    }),
    screen("material-guest", null, "guest", `/lessons/${ids.guide}`, {
      tab: "materials",
      stack: [{ s: "mat", id: "guide" }],
    }),
    screen("sign-in", null, "guest", "/", {
      tab: "home",
      stack: [{ s: "signin" }],
    }),
  ];
}
