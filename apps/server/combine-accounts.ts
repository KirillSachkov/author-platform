import type { PrepareAccountMerge } from "../../packages/runtime/account-merge.js";

export const prepareAccountMerge: PrepareAccountMerge = async () => ({
  summary: {
    purchases: 0,
    payments: 0,
    rights: 0,
    lessons: 0,
    bookmarks: 0,
    renewals: 0,
  },
  facts: [],
  apply: async () => {},
});
