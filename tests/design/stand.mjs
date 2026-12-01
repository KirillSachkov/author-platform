// Seeds the synthetic catalogue on a running stand. SQL facts and signed payments
// are applied by tests/design-fidelity-stand.py, which starts this process.
import { createInterface } from "node:readline";
import { prepareAuthor } from "./cases-edit.mjs";
import { seedOrders } from "./orders.mjs";
import { people, seed } from "./seed.mjs";

const { web, cookies, clubId, project, stage, facts } = JSON.parse(
  process.argv[2],
);
const answers = createInterface({ input: process.stdin })[
  Symbol.asyncIterator
]();
async function ask(request) {
  process.stdout.write(JSON.stringify(request) + "\n");
  const { value } = await answers.next();
  return JSON.parse(value);
}
async function call(role, path, body) {
  for (let turn = 0; ; turn++) {
    const reply = await fetch(web + "/api/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        "content-type": "application/json",
        origin: web,
        cookie: cookies[role],
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (reply.ok) return reply.json();
    if (reply.status !== 503 || turn > 4)
      throw Error(path + " " + reply.status + " " + (await reply.text()));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
const author = (path, body) => call("author", path, body);
const sql = (name, values = {}) => ask({ sql: name, values });
let result;
if (stage === "orders") result = await seedOrders({ sql, ...facts });
else if (stage === "author")
  result = await prepareAuthor({ call: author, sql, project, ids: facts.ids });
else {
  const ids = await seed({ call: author, sql, project });
  ids.clubId = clubId;
  const { offers, accounts } = await people({
    ids,
    as: call,
    sql,
    purchase: (role, offer) => ask({ purchase: offer, role }),
    offer: async (title, amount, parts) => {
      const {id} = await author("commerce/offers", {title,amount,parts});
      if (parts.some(p => p.kind === "course")) await ask({configureOffer:id,amount});
      return id;
    },
  });
  const { expires } = await call("member", "courses/club");
  result = { ids, offers, accounts, expires };
}
process.stdout.write(JSON.stringify({ result }) + "\n");
process.exit(0);
