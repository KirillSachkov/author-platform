import { centeredWorkspace } from "./centered-workspace.mjs";
// The owner's cabinet beside its static boards. The board keeps its own markup and styles;
// its synthetic text is replaced by the same records the platform holds.
import { execFileSync } from "node:child_process";

export function workScreen({ width, data }) {
  const device = width < 700 ? "p" : width < 1200 ? "t" : "d";
  window.source ??= document.querySelector(".frames").cloneNode(true);
  const frame = window.source.querySelector(".dev." + device).cloneNode(true);
  document.body.replaceChildren(frame);
  document.body.style.background = "var(--bg)";
  frame.style.cssText = "padding:0;border-radius:0;background:none";
  frame.querySelector(".scr").style.cssText =
    "width:100vw;min-height:100vh;border-radius:0;overflow:visible";
  frame.querySelector(".isl")?.remove();
  frame.querySelector(".vp").style.paddingTop = "0";
  const $ = (q, n = 0) => frame.querySelectorAll(q)[n];
  const text = (element, value) => {
    if (element) element.textContent = value;
  };
  const rows = (list, values, fill) => {
    const model = list.querySelector(":scope > .row, :scope > .tr:not(.th)");
    const copies = values.map((v) => {
      const copy = model.cloneNode(true);
      fill(copy, v);
      return copy;
    });
    for (const old of [
      ...list.querySelectorAll(":scope > .row, :scope > .tr:not(.th)"),
    ])
      old.remove();
    list.append(...copies);
  };
  const icon = (name) =>
    [...window.source.querySelectorAll(".sideb .si")]
      .find((s) => s.textContent === name)
      ?.querySelector("svg").innerHTML;
  new Function("frame", "$", "text", "rows", "icon", "data", data.edit)(
    frame,
    $,
    text,
    rows,
    icon,
    data,
  );
  return { height: Math.ceil(frame.getBoundingClientRect().height) };
}
const signature = `
const name=$(".sprof span span"); if(name){text($(".sava"),"А");name.firstChild.textContent="Автор"}`;
const tiles = `
const tile=(values)=>{for(const [i,card] of [...frame.querySelectorAll(".kpi")].entries()){const [label,value]=values[i];text(card.children[0],label);text(card.children[1],value);card.children[2].remove()}};`;
const zone = { timeZone: "Europe/Moscow" };
const short = (at, options) =>
  new Intl.DateTimeFormat("ru", { ...zone, ...options })
    .format(new Date(at))
    .replace(/ г\.$/, "")
    .replace(/\.$/, "");
const rub = (amount) =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 0,
  }).format(amount / 100);

export function cases(f) {
  // The same public operations the cabinet itself uses.
  const api = process.env.DESIGN_APP;
  const call = (path, body) =>
    JSON.parse(
      execFileSync(
        "curl",
        [
          "-s",
          api + "/api/v1/" + path,
          "-H",
          "cookie: " + f.cookies.author,
          "-H",
          "content-type: application/json",
          "-H",
          "origin: " + api,
          ...(body ? ["-d", JSON.stringify(body)] : []),
        ],
        { encoding: "utf8" },
      ),
    );
  const payments = call("commerce/payments");
  const { orders } = call("support", { action: "list", status: "paid" });
  const { offers, methods } = call("commerce/offers");
  const { students } = call("support", { action: "students" });
  const member = students.find((s) => s.email === "member@example.test");
  const card = call("support", {
    action: "student",
    accountId: member.accountId,
  });
  const byOrder = new Map(orders.map((o) => [o.id, o]));
  const revenue = rub(payments.reduce((n, p) => n + p.amount, 0));
  const month = short(new Date(), { month: "long" });
  const coming = call("courses/live").items.filter(
    (e) => !e.started && Date.parse(e.at) > Date.now(),
  );
  const sales = orders.slice(0, 3).map((o) => {
    const paid = payments.find((p) => p.order_id === o.id);
    return {
      name: o.email,
      what: o.title,
      time: short(paid.confirmed_at, { hour: "2-digit", minute: "2-digit" }),
      gold: o.title.startsWith("Клуб"),
    };
  });
  const until = (b) => b.rights.find((r) => r.active && r.expires)?.expires;
  const source = {
    membership: "Членство в клубе",
    direct: "Личная выдача",
    publication: "Выдача через бот",
  };
  const base = {
    role: "author",
    supplement: centeredWorkspace,
    prepare: workScreen,
    themes: ["light"],
    widths: [360, 390, 768, 1280, 1440, 1920],
  };
  const screen = (name, route, board, edit, values = {}, more = {}) => ({
    ...base,
    name,
    route,
    board,
    data: { edit: signature + tiles + edit, ...values },
    ...more,
  });
  const months = Array.from({ length: 12 }, (_, i) => {
    const now = new Date();
    return short(
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 15)),
      { month: "short" },
    ).slice(0, 3);
  });
  return [
    screen(
      "admin-overview",
      "/author",
      "AdminOverview",
      `
tile([["Выручка",data.revenue],["Платежи",data.count],["Черновики","0"],["Эфиры впереди",data.lives]]);
text($(".bars").previousElementSibling.firstChild,"Выручка");
[...frame.querySelectorAll(".bars span")].forEach((b,i)=>b.style.height=i===11?"80%":"0%");
[...frame.querySelectorAll(".blbl span")].forEach((b,i)=>text(b,data.months[i]));
$(".rows").innerHTML='<div class="row"><span class="rts">В курсах всё опубликовано.</span></div>';
rows($(".rows",1),data.sales,(r,s)=>{text(r.children[0],s.name[0].toUpperCase());r.children[0].classList.toggle("gold",s.gold);text(r.querySelector(".rtt"),s.name);text(r.querySelector(".rts"),s.what);text(r.querySelector(".mono"),s.time)});
[...$(".rows",2).querySelectorAll(".rts")].forEach((s)=>s.textContent=s.textContent.replace(" · 31 напоминание",""));`,
      {
        revenue,
        count: String(payments.length),
        lives: String(coming.length),
        months,
        sales,
      },
    ),
    screen(
      "admin-content",
      "/author/materials",
      "AdminContent",
      `
text($(".chip",1),"Знания · "+data.total);
const [courses,materials]=frame.querySelectorAll(".tbl");
["Курс","Доступ","Уроки","Черновики","Статус"].forEach((t,i)=>text(courses.querySelector(".th").children[i],t));
[...courses.querySelectorAll(".tr:not(.th)")].forEach((r,i)=>{const [a,n]=data.courses[i];text(r.querySelector(".only-m"),a+" · "+n);text(r.querySelector(".c2"),a);text(r.querySelector(".c3"),n);text(r.querySelector(".c4"),"нет");const b=r.lastElementChild;b.className="badge ok";text(b,"Опубликован")});
const kinds=Object.fromEntries([...materials.querySelectorAll(".tr:not(.th)")].map((r)=>[r.querySelector(".rtt").textContent,r.querySelector("svg").innerHTML]));
const glyph={text:kinds["Как выбрать микрофон"],video:kinds["Эфир: вопросы о монтаже"],file:kinds["План записи"]};
rows(materials,data.materials,(r,m)=>{r.querySelector(".pl svg").innerHTML=glyph[m.kind];text(r.querySelector(".rtt"),m.title);text(r.querySelector(".only-m"),[m.topic,m.date].filter(Boolean).join(" · "));text(r.querySelector(".c2"),m.topic);text(r.querySelector(".c3"),m.access);text(r.querySelector(".c4"),m.date)});
const all=document.createElement("span");all.className="btn sec";all.style.marginTop="10px";all.textContent="Показать все · "+data.total;materials.after(all);`,
      contentValues(call),
    ),
    screen(
      "admin-student",
      "/author/support/students/" + encodeURIComponent(member.accountId),
      "AdminStudents",
      `
$(".pg").firstElementChild.lastElementChild.remove();
$(".inp").lastChild.textContent="Подтверждённая почта, ID Telegram или кабинета";
const chips=[...frame.querySelectorAll(".chip")];["Ученики","Заказы","Уведомления о продажах"].forEach((t,i)=>text(chips[i],t));chips.slice(3).forEach((c)=>c.remove());
const tbl=$(".tbl");tbl.querySelectorAll(".th span")[1].textContent="Telegram";[...tbl.querySelectorAll(".th span")].slice(2).forEach((s)=>s.remove());
rows(tbl,data.students,(r,s)=>{r.style.background=s.on?"var(--sec)":"";text(r.querySelector(".av"),s.title[0].toUpperCase());r.querySelector(".av").classList.remove("gold");for(const [q,v] of [[".rtt",s.title],[".rts",s.id]]){text(r.querySelector(q),v);r.querySelector(q).style.cssText="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"}r.querySelector(".c2").innerHTML=s.telegram?'<span class="badge">Привязан</span>':'<span class="badge line">Не подключён</span>';r.querySelectorAll(".c3,.c4").forEach((c)=>c.remove())});
tbl.querySelectorAll(".tr").forEach((r)=>r.style.setProperty("--cols","1.8fr 1fr"));
const card=$(".aside .card");text(card.querySelector(".av"),"M");text(card.querySelector(".h2"),"member@example.test");text(card.querySelector(".rts"),"Telegram привязан");
const list=card.querySelector(".rows");const crown=list.children[0].querySelector(".pl").outerHTML,grid=list.children[1].querySelector(".pl").outerHTML;
rows(list,data.bases,(r,b)=>{r.querySelector(".pl").outerHTML=b.club?crown:grid;text(r.querySelector(".rtt"),b.title);text(r.querySelector(".rts"),b.sub)});
if(frame.classList.contains("p")){const main=$(".pg");const back=document.createElement("span");main.replaceChildren(back,$(".two"));$(".two").replaceChildren($(".two").lastElementChild);$(".aside .sh").remove();back.className="link";back.style.marginBottom="10px";back.innerHTML='<svg class="i" width="18" height="18" viewBox="0 0 24 24"><path d="M19 12H5M11 18l-6-6 6-6"></path></svg>Ученики'}`,
      {
        students: students.map((s) => ({
          title: s.email,
          id: s.accountId,
          telegram: s.telegram,
          on: s === member,
        })),
        bases: card.bases
          .filter((b) => !b.revoked && b.rights.some((r) => r.active))
          .map((b) => ({
            title: b.title,
            club: b.rights.some((r) => r.kind === "club"),
            sub: `${b.source ? source[b.source] : b.manual ? "Ручная выдача" : "Покупка"} · ${until(b) ? "до " + short(until(b), { day: "numeric", month: "long", year: "numeric" }) : "бессрочно"}`,
          })),
      },
      {
        difference:
          "Below the card the platform keeps its access bases, communities and history.",
      },
    ),
    screen(
      "admin-sales",
      "/author/payments",
      "AdminSales",
      `
text($(".segb"),data.month);tile([["Выручка",data.revenue],["Платежи",data.count],["Возвраты","0"],["Ждут выдачи","0"]]);
text($(".sh .link"),"Все заказы");
const cut="overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
rows($(".tbl"),data.rows,(r,p)=>{text(r.querySelector(".c4"),p.date);text(r.querySelector(".rtt"),p.who);r.querySelector(".rtt").style.cssText=cut;text(r.querySelector(".only-m"),p.what+" · "+p.date+" · "+p.sum);text(r.querySelector(".c2"),p.what);text(r.querySelector(".c3"),p.sum)});
$(".tbl").nextElementSibling.remove();
const aside=$(".aside .rows");const crown=aside.children[0].querySelector(".pl").outerHTML,grid=aside.children[2].querySelector(".pl").outerHTML;
rows(aside,data.plans,(r,p)=>{r.querySelector(".pl").outerHTML=p.club?crown:grid;text(r.querySelector(".rtt"),p.title);text(r.querySelector(".rts"),p.sub);text(r.querySelector(".link"),"Открыть")});
$(".aside .btn").lastChild.textContent="Тариф клуба";`,
      {
        month: month[0].toUpperCase() + month.slice(1),
        revenue,
        count: String(payments.length),
        rows: payments.map((p) => ({
          date: short(p.confirmed_at, { day: "numeric", month: "long" }),
          who: byOrder.get(p.order_id).email,
          what: byOrder.get(p.order_id).title,
          sum: rub(p.amount),
        })),
        plans: offers.map((o) => {
          const club = o.parts.find((p) => p.kind === "club");
          return {
            title: o.title,
            club: Boolean(club),
            sub: `${rub(o.amount)} · ${club ? `на ${club.months} мес.` : "навсегда"}`,
          };
        }),
      },
    ),
    screen(
      "admin-settings",
      "/author/settings",
      "AdminSettings",
      `
const groups=[...frame.querySelectorAll(".rows")];const open='<span class="link">Открыть</span>';
const pl=(name)=>[...window.source.querySelectorAll(".rows .row")].find((r)=>r.textContent.includes(name)).querySelector(".pl").innerHTML;
const svg=(inner,size=18)=>'<svg class="i" width="'+size+'" height="'+size+'" viewBox="0 0 24 24">'+inner+'</svg>';
const glyph={offer:pl("Оферта"),bell:pl("Напоминания"),card:pl("Платёжный"),users:pl("Помощник"),live:svg(icon("Эфиры")),chart:svg(icon("Обзор"))};
const set=(list,values)=>rows(list,values,(r,[g,t,s,a])=>{if(g)r.querySelector(".pl").innerHTML=glyph[g];text(r.querySelector(".rtt"),t);text(r.querySelector(".rts"),s);[...r.children].slice(2).forEach((c)=>c.remove());r.insertAdjacentHTML("beforeend",a)});
const link=(t)=>'<span class="link">'+t+'</span>',ok='<span class="badge ok">Подключено</span>',on='<span class="sw on"></span>';
set(groups[0],[["bell","Объявления","На главной и в Telegram",link("Создать")],["live","Эфиры","Расписание, начало и записи",open],["offer","Оферта","example.test",open]]);
set(groups[1],[["","Бот платформы","Цепочки, рассылки и выдача материалов",open]]);
set(groups[2],[["card","Платёжный сервис",data.paid?"Тестовая оплата":"Способы оплаты не подключены",data.paid?ok:""],["chart","История событий","Оплаты, выдачи, доставки и посещения",open]]);
set(groups[3],[["bell","Новые покупки","Личные сообщения о продажах, в Telegram",on],["bell","Продления клуба","Личные сообщения о продажах, в Telegram",on]]);
const save=document.createElement("span");save.className="btn sec";save.style.marginTop="10px";save.textContent="Сохранить";groups[3].after(save);
set(groups[4],[["users","author@example.test","Владелец",link("Аккаунт")],["users","Агентские клиенты","Рабочая среда с правами автора",link("Подключить")]]);`,
      { paid: methods.length > 0 },
      {
        difference:
          "Below the team the platform keeps the appearance and verification groups.",
        wait: 600,
      },
    ),
  ];
}
function contentValues(call) {
  const { matches } = call("materials", { action: "search", query: "" });
  const { cards } = call("courses/knowledge");
  const workspace = call("courses/club/guides", { action: "list" });
  const { offers } = call("commerce/offers");
  const club = new Set(
    workspace.selections.filter((s) => !s.archived).map((s) => s.id),
  );
  const sold = new Set(
    offers.flatMap((o) =>
      o.parts.filter((p) => p.kind === "course").map((p) => p.id),
    ),
  );
  const { courses } = call("courses", { action: "list" });
  const word = (n) =>
    n % 10 === 1 && n % 100 !== 11
      ? "урок"
      : n % 10 > 1 && n % 10 < 5 && (n % 100 < 12 || n % 100 > 14)
        ? "урока"
        : "уроков";
  const found = new Map(cards.map((c) => [c.id, c]));
  const materials = matches
    .map((m) => {
      const id = m.route.split("/").at(-1);
      const c = found.get(id);
      const at = c?.fact?.publishedAt;
      return {
        title: m.title,
        at: at ? Date.parse(at) : Infinity,
        kind: c?.fact?.kind ?? "text",
        topic: c?.fact?.topic ?? "",
        date: at ? short(at, { day: "numeric", month: "long" }) : "",
        access: c?.open
          ? "Всем"
          : club.has(id)
            ? "Клуб"
            : c?.courses.length
              ? "По покупке"
              : "",
      };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1))
    .slice(0, 10);
  return {
    total: matches.length,
    materials,
    courses: courses.map(({ id }) => {
      const { course } = call("courses", { action: "read", courseId: id });
      const n = course.entries
        .flatMap((e) => e.lessons ?? [e])
        .filter((l) => !l.optional).length;
      return [
        [sold.has(id) ? "По покупке" : "", club.has(id) ? "Клуб" : ""]
          .filter(Boolean)
          .join(" · "),
        `${n} ${word(n)}`,
      ];
    }),
  };
}
