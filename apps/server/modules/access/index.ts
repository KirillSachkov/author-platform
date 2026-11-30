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
  grantPurchase as persistPurchase,
  setPurchaseRevocation as persistRevocation,
} from "./adapters/database.js";

import { materialDeliveries } from "../activity/index.js";
import * as publications from "./adapters/publications.js";
export async function lessonAccess(
  subject: { accountId: string; role: "buyer" | "author" } | null,
) {
  const { grants, club, clubCourses } = await programmeRights(
    subject?.accountId,
  );
  const receipts = subject ? await materialDeliveries(subject.accountId) : [];
  const received = subject
    ? await publications.receivedPublications(
        receipts.map((r) => r.delivery).filter((id) => id !== null),
        subject.accountId,
      )
    : [];
  const materials = new Set(
    received.filter((g) => g.active).map((g) => g.material_id),
  );
  for (const item of club?.entries ?? []) {
    if (item.kind === "material") materials.add(item.id);
  }
  const allowsCourse = (course: string) =>
    subject?.role === "author" || grants.has(course);
  return {
    receipts,
    received,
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

export function preparePublication(
  ...args: Parameters<typeof publications.preparePublication>
) {
  return publications.preparePublication(...args);
}
export function confirmPublication(
  ...args: Parameters<typeof publications.confirmPublication>
) {
  return publications.confirmPublication(...args);
}
export function publicationFromToken(token: string) {
  return publications.publicationFromToken(token);
}

export async function programmeRights(account?: string) {
  const [direct, membership] = account
    ? await Promise.all([activeCourses(account), clubRights(account)])
    : ([[], null] as const);
  const grants = new Set<string>(direct);
  const clubCourses = new Set<string>();
  for (const item of membership?.entries ?? []) {
    if (item.kind !== "course") continue;
    grants.add(item.id);
    if (!item.archived) clubCourses.add(item.id);
  }
  return { grants, clubCourses, club: membership };
}

import { accountBasisRights as readBasis } from "./adapters/database.js";
export function accountBasisRights(account: string) {
  return readBasis(account);
}

export function changeSelections(
  items: { kind: "material" | "course"; id: string }[],
  action: "include" | "archive",
) {
  return club.changeSelections(items, action);
}

export function publicationContacts(
  ...args: Parameters<typeof publications.activePublicationContacts>
) {
  return publications.activePublicationContacts(...args);
}
