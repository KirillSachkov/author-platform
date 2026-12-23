import { clubId } from "../../../../packages/contracts/club-id.js";
import type { Part } from "../../../../packages/contracts/commerce.js";
import {
  localStateEmail,
  type LocalState,
} from "../../../../packages/contracts/local-roles.js";
import { resetStandRights } from "../access/index.js";
import { publishedProgrammeIds } from "../catalogue/index.js";
import { resetStandPurchase, standOrder } from "../commerce/index.js";
import { localStateAccount } from "../identity/index.js";

type StandPurchase = NonNullable<Parameters<typeof resetStandPurchase>[2]>;
interface Plan {
  contacts: "email" | "telegram" | "both";
  course?: true;
  // Days left in the club, negative after its end.
  left?: number;
  renewal?: "active" | "cancelled" | "declined";
}
const plans: Record<LocalState, Plan> = {
  new: { contacts: "email" },
  telegram: { contacts: "telegram" },
  course: { contacts: "email", course: true },
  club: { contacts: "email", left: 20 },
  renewing: { contacts: "both", left: 20, renewal: "active" },
  ending: { contacts: "both", left: 2, renewal: "cancelled" },
  ended: { contacts: "both", left: -7 },
  declined: { contacts: "both", left: -0.25, renewal: "declined" },
};
const day = 24 * 60 * 60 * 1000;
// The end is counted in days: a calendar month from a paid date would move it
// at the end of long months, and "two days left" could already be over.
const period = 30;
const copies = 100;

function clubPurchase(left: number, renewal: Plan["renewal"]): StandPurchase {
  const due = new Date(Date.now() + left * day);
  return {
    part: {
      kind: "club",
      id: clubId,
      title: "Закрытый клуб",
      days: null,
      months: 1,
      recurring: Boolean(renewal),
    },
    amount: 300000,
    paidAt: new Date(due.getTime() - period * day),
    ...(renewal ? { subscription: { state: renewal, due } } : {}),
  };
}

// Finds an account that nobody has changed and puts its rights back to the start.
export async function prepareLocalState(state: LocalState) {
  const { contacts, course, left, renewal } = plans[state];
  let purchase: StandPurchase | undefined;
  if (left !== undefined) purchase = clubPurchase(left, renewal);
  if (course) {
    const [id] = await publishedProgrammeIds();
    if (!id) return "no_course" as const;
    const part: Part = { kind: "course", id, title: "Курс", days: null };
    purchase = { part, amount: 990000, paidAt: new Date(Date.now() - day) };
  }
  for (let copy = 1; copy <= copies; copy++) {
    const account = `local-${state}-${copy}`;
    const email = contacts === "telegram" ? null : localStateEmail(state, copy);
    if (
      !(await localStateAccount(account, email, contacts !== "email")) ||
      !(await resetStandPurchase(account, email, purchase))
    )
      continue;
    await resetStandRights(
      account,
      purchase && {
        basis: standOrder(account),
        parts: [purchase.part],
        start: purchase.paidAt,
        days: course ? null : period,
      },
    );
    return account;
  }
  return undefined;
}
