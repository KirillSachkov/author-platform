// Purchases in every state of the payment board, for the comparison stand only.
// `sql` runs a named statement of tests/design_fixture.py and returns its rows.
import { randomUUID } from "node:crypto";

export async function seedOrders({ sql, offers, accounts }) {
  const orders = {};
  const add = async (
    name,
    offer,
    { attempt, purchase, revoked, role = "new" } = {},
  ) => {
    const id = randomUUID();
    await sql("order", {
      id,
      account: accounts[role],
      email: role + "@example.test",
      offer,
    });
    if (attempt)
      await sql("order-attempt", {
        order: id,
        external: randomUUID(),
        status: attempt,
      });
    if (purchase)
      await sql(revoked ? "order-refunded" : "order-paid", { order: id });
    orders[name] = id;
  };
  await add("awaiting", offers.first);
  await add("unknown", offers.first, { attempt: "unknown" });
  await add("failed", offers.first, { attempt: "failed" });
  await add("refunded", offers.first, {
    attempt: "refunded",
    purchase: true,
    revoked: true,
  });
  await add("clubAwaiting", offers.club6, { attempt: "pending" });
  await add("clubUnknown", offers.club6, { attempt: "unknown", role: "checking" });
  for (const [name, role, offer] of [
    ["issued", "bought", offers.first],
    ["clubIssued", "joined", offers.club6],
    ["clubMember", "member", offers.club6],
  ]) {
    const rows = await sql("order-of", { account: accounts[role], offer });
    orders[name] = rows[0][0];
  }
  orders.owned = randomUUID();
  await sql("order", {id: orders.owned, account: accounts.bought, email: "bought@example.test", offer: offers.first});
  // A member who pays for the club every month.
  await sql("club-consent", {
    id: randomUUID(),
    order: orders.clubMember,
    // At this instant the accepted Moscow date is one day ahead of the UTC billing date.
    due: "2031-12-11T23:10:00.000Z",
    account: accounts.member,
  });
  return orders;
}
