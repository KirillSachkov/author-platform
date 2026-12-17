import type { PrepareAccountMerge } from "../../packages/runtime/account-merge.js";
import { combineRights } from "./modules/access/index.js";
import { combineOrders } from "./modules/commerce/index.js";
import { combinePreferences } from "./modules/funnels/index.js";
import { combineLearning } from "./modules/learning/index.js";

export const prepareAccountMerge: PrepareAccountMerge = async (query, pair) => {
  const access = await combineRights(query, pair);
  const orders = await combineOrders(query, pair);
  if (!orders || (orders.renewals && access.lifetime)) return null;
  const progress = await combineLearning(query, pair);
  const preferences = await combinePreferences(query, pair);
  return {
    summary: {
      purchases: orders.purchases,
      payments: orders.payments,
      rights: access.rights,
      lessons: progress.lessons,
      bookmarks: progress.bookmarks,
      renewals: orders.renewals,
    },
    facts: [access.facts, orders.facts, progress.facts],
    async apply() {
      await orders.apply(access.member);
      await access.apply();
      await progress.apply();
      await preferences();
    },
  };
};
