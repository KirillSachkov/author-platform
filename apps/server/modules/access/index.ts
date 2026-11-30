import * as club from "./adapters/club.js";
export function clubRights(account: string) {
  return club.clubRights(account);
}
export function clubSelections() {
  return club.clubSelections();
}
export function changeSelection(
  kind: "course" | "material",
  id: string,
  action: "include" | "archive",
) {
  return club.changeSelection(kind, id, action);
}

import {
  activeCourses,
  activeMaterials,
  grantPurchase as persistPurchase,
  setPurchaseRevocation as persistRevocation,
} from "./adapters/database.js";

export async function lessonAccess(
  subject: { accountId: string; role: "buyer" | "author" } | null,
) {
  const grants = new Set(subject ? await activeCourses(subject.accountId) : []);
  const club = subject ? await clubRights(subject.accountId) : null;
  const clubCourses = new Set<string>();
  const materials = new Set(
    subject ? await activeMaterials(subject.accountId) : [],
  );
  for (const item of club?.entries ?? []) {
    if (item.kind === "course") {
      grants.add(item.id);
      if (!item.archived) clubCourses.add(item.id);
    } else materials.add(item.id);
  }
  const allowsCourse = (course: string) =>
    subject?.role === "author" || grants.has(course);
  return {
    allowsCourse,
    clubCourses,
    materials,
    grants,
    allows(
      edition: "preview" | "published",
      open: boolean,
      courses: string[],
      material: string,
    ) {
      return (
        subject?.role === "author" ||
        (edition === "published" &&
          (open ||
            materials.has(material) ||
            courses.some((id) => grants.has(id))))
      );
    },
  };
}
export function grantPurchase(
  purchase: string,
  account: string,
  paidAt: string,
  parts: import("../../../../packages/contracts/commerce.js").Part[],
  transaction: Parameters<typeof persistPurchase>[4],
) {
  return persistPurchase(purchase, account, paidAt, parts, transaction);
}

export function setPurchaseRevocation(
  transaction: Parameters<typeof persistRevocation>[0],
  purchase: string,
  revoked: boolean,
) {
  return persistRevocation(transaction, purchase, revoked);
}
import {
  communityRights as readRights,
  purchasedCommunities as readBundled,
} from "./adapters/database.js";
export function communityRights(account: string) {
  return readRights(account);
}
export function purchasedCommunities(account: string, course: string) {
  return readBundled(account, course);
}

import { lockedCommunityExpiry as readLockedCommunityExpiry } from "./adapters/database.js";
export function lockedCommunityExpiry(
  query: import("../../../../packages/runtime/transaction-query.js").TransactionQuery,
  account: string,
  target: string,
) {
  return readLockedCommunityExpiry(query, account, target);
}

export function clubTerm(
  client: Parameters<typeof club.clubTerm>[0],
  account: string,
) {
  return club.clubTerm(client, account);
}
