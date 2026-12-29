import { readOnce } from "../../../../packages/runtime/request-reads.js";
import type { ClubMonths } from "../../../../packages/contracts/commerce.js";
import * as club from "./adapters/club.js";
export function clubRights(
  account: string,
  client?: Parameters<typeof club.clubRights>[1],
) {
  return client
    ? club.clubRights(account, client)
    : readOnce(["clubRights", account], () => club.clubRights(account));
}
export async function offerRights(
  account: string,
  client?: Parameters<typeof activeCourses>[1],
) {
  // A transaction shares one connection. Only pooled reads can run concurrently.
  const [direct, communities, membership] = client
    ? [
        await activeCourseRights(account, client),
        await readRights(account, client),
        await club.clubRights(account, client),
      ]
    : await Promise.all([
        activeCourseRights(account),
        readRights(account),
        clubRights(account),
      ]);
  const clubCourses = new Set(
    membership.entries
      .filter((entry) => entry.kind === "course")
      .map((entry) => entry.id),
  );
  return {
    direct: new Set(direct.map((r) => r.course_id)),
    lifetime: new Set(direct.filter((r) => r.lifetime).map((r) => r.course_id)),
    communities,
    membership,
    clubCourses,
  };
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
  activeCourseRights,
  grantPurchase as persistPurchase,
  setPurchaseRevocation as persistRevocation,
} from "./adapters/database.js";

import { materialDeliveries } from "../activity/index.js";
import * as publications from "./adapters/publications.js";
type Subject = { accountId: string; role: "buyer" | "author" } | null;
// Every caller within one request gets the same sets and only reads them.
export function lessonAccess(subject: Subject) {
  return readOnce(["lessonAccess", subject?.accountId, subject?.role], () =>
    readLessonAccess(subject),
  );
}
async function readLessonAccess(subject: Subject) {
  const { grants, club, clubCourses, direct } = await programmeRights(
    subject?.accountId,
  );
  const { receipts, received } = subject
    ? await personalMaterials(subject.accountId)
    : { receipts: [], received: [] };
  const materials = new Set(
    received.filter((g) => g.active).map((g) => g.material_id),
  );
  const clubMaterials = new Set<string>();
  const recordings = new Set<string>();
  for (const item of club?.entries ?? []) {
    if (item.kind !== "material") continue;
    materials.add(item.id);
    clubMaterials.add(item.id);
  }
  const clubRecordings = new Set<string>();
  if (club?.active)
    for (const row of await sessionMaterials([], true))
      clubRecordings.add(row.material_id);
  if (grants.size)
    for (const row of await sessionMaterials([...grants], false))
      recordings.add(row.material_id);
  for (const id of clubRecordings) recordings.add(id);
  for (const id of recordings) materials.add(id);
  const allowsCourse = (course: string) =>
    subject?.role === "author" || grants.has(course);
  return {
    receipts,
    direct,
    received,
    allowsCourse,
    clubCourses,
    clubMaterials,
    recordings,
    clubRecordings,
    club,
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

export function tryLockClub(
  client: Parameters<typeof club.tryLockClub>[0],
  account: string,
) {
  return club.tryLockClub(client, account);
}

export function clubTerm(
  client: Parameters<typeof club.clubTerm>[0],
  account: string,
  months: ClubMonths = 1,
) {
  return club.clubTerm(client, account, months);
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

export function programmeRights(account?: string) {
  return readOnce(["programmeRights", account], () =>
    readProgrammeRights(account),
  );
}
async function readProgrammeRights(account?: string) {
  const [courses, membership] = account
    ? await Promise.all([activeCourses(account), clubRights(account)])
    : ([[], null] as const);
  const direct = [...courses];
  const grants = new Set<string>(direct);
  const clubCourses = new Set<string>();
  for (const item of membership?.entries ?? []) {
    if (item.kind !== "course") continue;
    grants.add(item.id);
    if (!item.archived) clubCourses.add(item.id);
  }
  return { grants, direct: new Set(direct), clubCourses, club: membership };
}

import { courseAndPurchaseRights } from "./adapters/database.js";
import { clubId } from "../../../../packages/contracts/club-id.js";

async function personalMaterials(account: string) {
  const receipts = await materialDeliveries(account);
  const received = await publications.receivedPublications(
    receipts.map((r) => r.delivery).filter((id) => id !== null),
    account,
  );
  return { receipts, received };
}

export async function accountAccessBases(account: string) {
  const [courseAndPurchases, { received }, membership] = await Promise.all([
    courseAndPurchaseRights(account),
    personalMaterials(account),
    clubRights(account),
  ]);
  const rows = [
    ...courseAndPurchases.map((row) => ({
      ...row,
      title:
        row.source === "migration"
          ? "Перенос курса"
          : row.source === "direct"
            ? "Личная выдача курса"
            : "Покупка",
    })),
    // Bundle components have already been counted by courseAndPurchaseRights.
    ...received
      .filter((row) => !row.bundled)
      .map((row) => ({
        id: row.basis,
        source: row.direct ? ("direct" as const) : ("publication" as const),
        title: row.direct ? "Личная выдача материала" : row.source,
        kind: "material",
        target: row.material_id,
        expires: row.expires_at?.toISOString() ?? null,
        active: row.active,
        revoked: false,
      })),
    ...membership.entries.map((entry) => ({
      id: clubId,
      source: "membership" as const,
      title: "Материалы и курсы клуба",
      kind: entry.kind,
      target: entry.id,
      expires: membership.expires?.toISOString() ?? null,
      active: true,
      revoked: false,
    })),
  ];
  type Row = (typeof rows)[number];
  const bases = new Map<
    string,
    {
      id: string;
      source: Row["source"];
      title: string;
      revoked: boolean;
      rights: (Pick<Row, "kind" | "target" | "expires" | "active"> & {
        label?: string;
      })[];
    }
  >();
  for (const row of rows) {
    const { id, source, title, revoked, kind, target, expires, active } = row;
    const key = source === "direct" ? kind + "/" + id : source + "/" + id;
    const basis = bases.get(key) ?? { id, source, title, revoked, rights: [] };
    basis.rights.push({
      kind,
      target,
      expires,
      active,
      ...("label" in row && row.label ? { label: row.label } : {}),
    });
    bases.set(key, basis);
  }
  return [...bases.values()];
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
import { sessionMaterials, saveSessionMaterials } from "./adapters/database.js";
export function grantSessionMaterials(
  ...args: Parameters<typeof saveSessionMaterials>
) {
  return saveSessionMaterials(...args);
}

export async function transferredTerms(account: string) {
  return (await courseAndPurchaseRights(account)).flatMap((r) =>
    r.label
      ? [
          {
            title: r.label,
            active: r.active,
            expires: r.expires && new Date(r.expires).toISOString(),
          },
        ]
      : [],
  );
}

import {
  manualTerms as termsForGrant,
  issueManual as persistManual,
} from "./adapters/database.js";
export function manualTerms(...args: Parameters<typeof termsForGrant>) {
  return termsForGrant(...args);
}
export function issueManual(...args: Parameters<typeof persistManual>) {
  return persistManual(...args);
}
import { extendManual as persistExtension } from "./adapters/database.js";
export function extendManual(...args: Parameters<typeof persistExtension>) {
  return persistExtension(...args);
}

export function activeClubAccounts(
  query: Parameters<typeof club.activeClubAccounts>[0],
) {
  return club.activeClubAccounts(query);
}

import { planMerge as combineRightsPlan } from "./adapters/merge.js";
export function combineRights(...args: Parameters<typeof combineRightsPlan>) {
  return combineRightsPlan(...args);
}

import * as transferAccess from "./adapters/transfer.js";
export function inspectTransferAccess(
  ...args: Parameters<typeof transferAccess.inspectTransferAccess>
) {
  return transferAccess.inspectTransferAccess(...args);
}
export function grantStamp(
  ...args: Parameters<typeof transferAccess.grantStamp>
) {
  return transferAccess.grantStamp(...args);
}
export function removeImportedGrant(
  ...args: Parameters<typeof transferAccess.removeImportedGrant>
) {
  return transferAccess.removeImportedGrant(...args);
}
export function importGrant(
  ...args: Parameters<typeof transferAccess.importGrant>
) {
  return transferAccess.importGrant(...args);
}
export function issueRosterPlace(
  ...args: Parameters<typeof transferAccess.issueRosterPlace>
) {
  return transferAccess.issueRosterPlace(...args);
}
export function rosterPlaceHolder(
  ...args: Parameters<typeof transferAccess.rosterPlaceHolder>
) {
  return transferAccess.rosterPlaceHolder(...args);
}
export function withdrawRosterPlace(
  ...args: Parameters<typeof transferAccess.withdrawRosterPlace>
) {
  return transferAccess.withdrawRosterPlace(...args);
}
export function clubRevoked(
  ...args: Parameters<typeof transferAccess.clubRevoked>
) {
  return transferAccess.clubRevoked(...args);
}
export type { GrantHandle, GrantWindow } from "./transfer.js";
export function openedPublication(token: string, id: string) {
  return publications.openedPublication(token, id);
}
export function issuedPublications(bot: string, source?: string, id?: string) {
  return publications.issuedPublications(bot, source, id);
}
export function openedLinks(bot: string) {
  return publications.openedLinks(bot);
}

export function materialStatistics(bot: string) {
  return publications.materialStatistics(bot);
}

import {
  grantStandLearner as persistStandLearner,
  resetStandRights as persistStandRights,
} from "./adapters/database.js";
export function resetStandRights(
  ...args: Parameters<typeof persistStandRights>
) {
  return persistStandRights(...args);
}
export function grantStandLearner(account: string, courses: string[]) {
  return persistStandLearner(account, courses);
}

export function clubTerms() {
  return club.clubTerms();
}
export function publicationReaders(bot: string) {
  return publications.publicationReaders(bot);
}
