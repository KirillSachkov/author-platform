import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { linkCommand } from "../apps/web/personal-link-form.js";
import { linkRefusal } from "../apps/web/link-refusals.js";
import {
  personalLinkCommand,
  type PersonalLink,
} from "../packages/contracts/personal-links.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

const command = "00000000-0000-4000-8000-000000000297";
const course = "00000000-0000-4000-8000-000000000101";
const group = "00000000-0000-4000-8000-000000000039";
const offer = "00000000-0000-4000-8000-000000000201";

/** The fields the form sends: the hidden ones are absent. */
function filled(values: Record<string, string | string[]>) {
  const fields = new FormData();
  for (const [name, value] of Object.entries(values))
    for (const item of [value].flat()) fields.append(name, item);
  return fields;
}
const usual = { limit: "one", recipient: "any", expiry: "never", note: "" };
function sent(values: Record<string, string | string[]>) {
  const body = linkCommand(command, filled({ ...usual, ...values }));
  assert.ok(!("error" in body), JSON.stringify(body));
  // The server reads the command strictly.
  personalLinkCommand.parse(body);
  return body;
}

await test("a lifetime in the club needs only a price", () => {
  assert.deepEqual(
    sent({ product: "club", months: "lifetime", price: "45000.50" }),
    {
      id: command,
      product: { kind: "club", months: null, recurring: false },
      amount: 4500050,
      limit: 1,
    },
  );
});

await test("three months are sold by a link once or with renewal", () => {
  const club = { product: "club", months: "3", price: "300" };
  for (const [payment, recurring] of [
    ["once", false],
    ["auto", true],
  ] as const)
    assert.deepEqual(sent({ ...club, payment, span: "all" }).product, {
      kind: "club",
      months: 3,
      recurring,
    });
});

await test("a subscription keeps the price of the link for every payment or for the first ones", () => {
  const club = {
    product: "club",
    months: "6",
    price: "470",
    payment: "auto",
  };
  assert.deepEqual(sent({ ...club, span: "all" }).product, {
    kind: "club",
    months: 6,
    recurring: true,
  });
  const first = { ...club, span: "first", periods: "2", regular: "650" };
  assert.deepEqual(sent(first).product, {
    kind: "club",
    months: 6,
    recurring: true,
    discount: { regularAmount: 65000, periods: 2 },
  });
  assert.deepEqual(
    linkCommand(command, filled({ ...usual, ...first, regular: "470" })),
    { error: "Обычная цена должна быть выше цены по ссылке." },
  );
});

await test("a set takes the terms of an offer, and the author names the share of support", () => {
  const set = {
    product: "courses",
    price: "20000",
    source: offer,
    part: [`course:${course}`, `community:${group}`],
    [`title-${course}`]: "Ритм",
    [`access-${course}`]: "forever",
    [`title-${group}`]: "Практикум",
    [`access-${group}`]: "days",
    [`days-${group}`]: "30",
    title: " Ритм с практикумом ",
    base: "25000",
    support: "5000",
  };
  assert.deepEqual(sent(set).product, {
    kind: "courses",
    title: "Ритм с практикумом",
    parts: [
      { kind: "course", id: course, title: "Ритм", days: null },
      { kind: "community", id: group, title: "Практикум", days: 30 },
    ],
    terms: {
      offer,
      baseAmount: 2500000,
      materialsAmount: 1500000,
      supportAmount: 500000,
    },
  });
  const own = {
    ...set,
    source: "own",
    base: "",
    support: "0",
    title: "",
    url: "https://example.test/terms",
    label: "Принимаю условия",
    summary: "Доступ после оплаты.",
    text: "Условия.",
  };
  assert.deepEqual(sent(own).product, {
    kind: "courses",
    parts: [
      { kind: "course", id: course, title: "Ритм", days: null },
      { kind: "community", id: group, title: "Практикум", days: 30 },
    ],
    terms: {
      url: "https://example.test/terms",
      label: "Принимаю условия",
      summary: "Доступ после оплаты.",
      text: "Условия.",
      baseAmount: 2000000,
      materialsAmount: 2000000,
      supportAmount: 0,
    },
  });
  const refused = (change: object) =>
    linkCommand(command, filled({ ...usual, ...set, ...change }));
  assert.deepEqual(refused({ part: `community:${group}` }), {
    error: "Выбери хотя бы один курс.",
  });
  assert.deepEqual(refused({ support: "20001" }), {
    error: "Сопровождение не может стоить больше всей покупки.",
  });
  assert.deepEqual(refused({ base: "19999" }), {
    error: "Цена до скидки не может быть ниже цены по ссылке.",
  });
});

await test("the limit, the recipient, the end in local time and the note reach the command", () => {
  const club = { product: "club", months: "lifetime", price: "1" };
  const full = sent({
    ...club,
    limit: "several",
    count: "3",
    recipient: "email",
    email: "Reader@example.test",
    expiry: "until",
    until: "2099-01-05T20:00",
    note: " После созвона ",
  });
  assert.deepEqual(
    {
      limit: full.limit,
      recipient: full.recipient,
      expiresAt: full.expiresAt,
      note: full.note,
    },
    {
      limit: 3,
      recipient: { email: "Reader@example.test" },
      expiresAt: new Date(2099, 0, 5, 20).toISOString(),
      note: "После созвона",
    },
  );
  assert.equal(sent({ ...club, limit: "any" }).limit, null);
  for (const [typed, telegram] of [
    ["sample_name", "@sample_name"],
    ["@Sample_Name", "@Sample_Name"],
    ["https://t.me/sample_name", "@sample_name"],
    ["1000000297", "1000000297"],
  ])
    assert.deepEqual(
      sent({ ...club, recipient: "telegram", telegram: typed! }).recipient,
      { telegram },
    );
});

await test("every refusal of the guide has a text of its own", () => {
  const guide = readFileSync("docs/design/personal-links.md", "utf8");
  const codes = [...guide.matchAll(/^\| 4\d\d `([a-z_]+)`/gm)].map(
    (m) => m[1]!,
  );
  assert.ok(codes.includes("request_rejected"), "The table of the guide");
  const texts = [...codes, "link_not_found", "unheard_of"].map(linkRefusal);
  assert.equal(new Set(texts).size, texts.length);
  for (const text of texts) assert.match(text, /[А-Яа-я]/);
  // The owner meets this one first: it says where the permission is and what it does not open.
  const permission = linkRefusal("club_sales_not_authorized");
  assert.match(permission, /на сервере/);
  assert.match(permission, /Обычные продажи не изменятся/);
});

const link = (n: number, change: Partial<PersonalLink>): PersonalLink => {
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  return {
    id,
    request: id,
    url: "https://site.example.test/offers/" + id,
    title: "Бессрочное членство в клубе",
    product: { kind: "club", months: null, recurring: false },
    amount: 4500000,
    currency: "RUB",
    note: null,
    recipient: null,
    limit: 1,
    expiresAt: null,
    createdAt: "2026-12-29T10:00:00.000Z",
    disabledAt: null,
    state: "open",
    purchases: 0,
    buyers: [],
    ...change,
  };
};
const terms = {
  url: "https://example.test/terms",
  label: "Принимаю условия",
  summary: "Доступ после оплаты.",
  baseAmount: 2500000,
  materialsAmount: 2000000,
  supportAmount: 500000,
};
const parts = [
  { kind: "course" as const, id: course, title: "<i>Ритм</i>", days: null },
  { kind: "community" as const, id: group, title: "Практикум", days: 30 },
];

await test("the section lists the links with their buyers and shows what the author typed as text", async (t) => {
  const buyer = {
    account: "reader-1",
    order: "00000000-0000-4000-8000-000000000401",
    email: "reader@example.test",
    telegram: null,
    paidAt: "2026-12-29T11:00:00.000Z",
    refunded: true,
  };
  const kept = { ...buyer, refunded: false };
  const later = { ...kept, account: "reader-2" };
  const links = [
    link(1, { note: "<script>alert(1)</script>" }),
    link(2, {
      title: "<i>Набор</i>",
      product: { kind: "courses", parts, terms },
      amount: 2000000,
      state: "used",
      purchases: 1,
      buyers: [buyer],
      recipient: { telegram: "1000000297", username: "@sample_name" },
    }),
    link(3, {
      product: {
        kind: "club",
        months: 6,
        recurring: true,
        discount: { regularAmount: 6500000, periods: 2 },
      },
      state: "busy",
      limit: 3,
      expiresAt: "2099-01-05T17:00:00.000Z",
    }),
    link(4, { state: "disabled", limit: null }),
    link(5, { state: "used", purchases: 2, buyers: [kept, later] }),
    link(6, { state: "used", purchases: 2, buyers: [buyer, later] }),
  ];
  let broken = false;
  const web = await startWebFixture((req, res) => {
    if (req.headers.cookie !== "session=author")
      return json(res, 403, { error: "forbidden" });
    switch (req.url) {
      case "/api/v1/commerce/personal-links":
        return broken ? json(res, 503, {}) : json(res, 200, { links });
      case "/api/v1/commerce/personal-links/sources":
        return json(res, 200, {
          groups: [{ id: group, title: "Практикум" }],
          offers: [
            { id: offer, title: "<b>Ритм</b>", amount: 2500000, parts, terms },
          ],
        });
      case "/api/v1/courses?published=1":
        return json(res, 200, {
          author: true,
          courses: [{ id: course, title: "<i>Ритм</i>" }],
        });
    }
    return json(res, 404, {});
  });
  t.after(web.close);
  const headers = { Cookie: "session=author" };
  const address = web.url + "/author/payments?links=1";
  const read = async (query = "") => {
    const reply = await fetch(address + query, { headers });
    return (await reply.text()).replaceAll("\u00a0", " ");
  };
  assert.equal((await fetch(address)).status, 403);

  const html = await read();
  assert.ok(!/<script>alert|<i>|<b>Ритм/.test(html));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  const card = (n: number) =>
    html.split(`data-link="${links[n - 1]!.id}"`)[1]!.split("</article>")[0]!;
  assert.match(card(1), /45 000 ₽/);
  assert.match(card(1), /Можно купить/);
  assert.match(card(1), /0 из 1/);
  assert.ok(card(1).includes(`data-copy="${links[0]!.url}"`));
  assert.ok(card(1).includes("data-disable"));
  assert.match(card(2), /Использована/);
  assert.match(card(2), /@sample_name/);
  assert.match(card(2), /Практикум – 30 дней/);
  assert.match(card(2), /Возврат/);
  assert.ok(card(2).includes('href="/author/support/students/reader-1"'));
  assert.ok(card(2).includes(`href="/author/support/${buyer.order}"`));
  assert.ok(!card(2).includes("data-disable"));
  assert.match(card(3), /Идёт оплата/);
  assert.match(card(3), /2 платежа по 45 000 ₽, затем по 65 000 ₽/);
  assert.match(card(3), /5 января 2099/);
  assert.match(card(4), /Отключена/);
  assert.match(card(4), /без ограничения/);
  assert.ok(!card(4).includes("data-disable"));
  // The bank has confirmed a payment after its refusal: the place was paid twice.
  assert.match(card(5), /2 из 1/);
  assert.match(card(5), /Оплачено больше покупок, чем ты разрешил/);
  assert.match(card(5), /можно вернуть[^<]*«Платежи»/);
  assert.match(card(6), /Оплачено больше покупок/);
  assert.doesNotMatch(card(6), /можно вернуть/);
  for (const n of [1, 2, 3, 4])
    assert.doesNotMatch(card(n), /Оплачено больше покупок/);

  // Before any script runs the form already warns about a link that can be passed on.
  assert.match(html, /<p[^>]*data-when="limit=one recipient=any">/);
  const created = await read("&created=" + links[0]!.id);
  assert.ok(created.includes(`>${links[0]!.url}</output>`));
  assert.ok(!html.includes("</output>"));

  broken = true;
  const partly = await read();
  assert.match(partly, /Не удалось загрузить список/);
  assert.match(partly, /data-new-link/);
});
