// Reviewed, synthetic export of one product. Source labels are opaque within this fixture.
export function syntheticSnapshot() {
  const grant = {
    id: "original",
    accountId: "reader",
    source: "manual",
    sourceRef: "course-1",
    capabilities: ["materials", "community"],
    coverage: { productIds: ["optics"], materialIds: [] },
    startsAt: "2020-01-01T00:00:00.000Z",
    validUntil: null,
    revokedAt: null,
    revision: 1,
  };
  return {
    revision: 1,
    productId: "optics",
    published: [
      { materialId: "light", slug: "morning-light", access: "closed" },
    ],
    placements: [{ productId: "optics", materialId: "light" }],
    accounts: [
      { id: "reader", telegramSubjectRef: "old-subject" },
      { id: "unmatched", telegramSubjectRef: null },
    ],
    accountLinks: [
      { accountId: "reader", identityRef: "old-subject", revision: 1 },
    ],
    community: [
      {
        accountId: "reader",
        identityRef: "old-subject",
        linkRevision: 1,
        access: { kind: "lifetime" },
      },
    ],
    grants: [
      grant,
      {
        ...grant,
        id: "unmatched",
        accountId: "unmatched",
        sourceRef: "course-2",
      },
      {
        ...grant,
        id: "expired",
        sourceRef: "course-3",
        validUntil: "2021-01-01T00:00:00.000Z",
      },
      {
        ...grant,
        id: "revoked",
        sourceRef: "course-4",
        revokedAt: "2021-01-01T00:00:00.000Z",
      },
    ],
    reading: [
      {
        accountId: "reader",
        materialId: "light",
        isRead: true,
        readAt: "2020-05-01T10:00:00.000Z",
        version: 1,
      },
    ],
  };
}
const unique = (rows, predicate) => {
  const matches = rows.filter(predicate);
  return matches.length === 1 ? matches[0] : undefined;
};
const instant = (s) => typeof s === "string" && Number.isFinite(Date.parse(s));
export function planSnapshot(source, target, now) {
  const review = [],
    rights = [],
    reads = [],
    aliases = {};
  const materials = new Map(),
    accounts = new Map();
  for (const a of source.accounts) {
    const id = target.accounts[a.id];
    if (
      id &&
      unique(source.accounts, (x) => x.id === a.id) &&
      Object.values(target.accounts).filter((v) => v === id).length === 1
    )
      accounts.set(a.id, id);
    else review.push("account:" + a.id);
  }
  const coursePlacements = source.placements.filter(
    (p) => p.productId === source.productId,
  );
  for (const { materialId } of coursePlacements) {
    const pub = unique(source.published, (p) => p.materialId === materialId);
    const id = target.materials[materialId];
    const actual = unique(target.publications, (p) => p.id === id);
    if (
      !pub ||
      !actual ||
      !["free", "closed"].includes(pub.access) ||
      actual.open !== (pub.access === "free") ||
      !unique(coursePlacements, (p) => p.materialId === materialId) ||
      Object.values(target.materials).filter((v) => v === id).length !== 1
    ) {
      review.push("publication:" + materialId);
      continue;
    }
    materials.set(materialId, id);
    if (
      /^[a-z0-9-]+$/.test(pub.slug) &&
      unique(source.published, (p) => p.slug === pub.slug)
    )
      aliases["/materials/" + pub.slug] = "/lessons/" + id;
    else review.push("link:" + materialId);
  }
  const complete =
    materials.size > 0 &&
    materials.size === coursePlacements.length &&
    target.publications.length === materials.size;
  if (!complete) review.push("programme:" + source.productId);
  for (const g of source.grants) {
    const account = accounts.get(g.accountId);
    if (!account) continue;
    if (
      !unique(source.grants, (other) => other.id === g.id) ||
      !unique(
        source.grants,
        (other) => other.source === g.source && other.sourceRef === g.sourceRef,
      ) ||
      !instant(g.startsAt) ||
      (g.validUntil !== null && !instant(g.validUntil)) ||
      (g.revokedAt !== null && !instant(g.revokedAt))
    ) {
      review.push("grant:" + g.id);
      continue;
    }
    if (
      g.revokedAt ||
      Date.parse(g.startsAt) > now ||
      Date.parse(g.validUntil) <= now
    )
      continue;
    if (
      !complete ||
      g.coverage?.wholePlatform ||
      g.coverage?.productIds?.length !== 1 ||
      g.coverage.productIds[0] !== source.productId ||
      g.coverage.materialIds?.length !== 0 ||
      !g.capabilities.every((c) => ["materials", "community"].includes(c))
    ) {
      review.push("scope:" + g.id);
      continue;
    }
    const add = (kind, id, expires = g.validUntil) =>
      rights.push({ source: g.id, account, kind, id, expires });
    if (g.capabilities.includes("materials")) add("course", target.course);
    if (g.capabilities.includes("community")) {
      const old = unique(source.accounts, (x) => x.id === g.accountId);
      const link = unique(
        source.accountLinks,
        (x) => x.accountId === g.accountId,
      );
      const desired = unique(
        source.community,
        (x) => x.accountId === g.accountId,
      );
      if (
        target.group &&
        link?.identityRef &&
        link.identityRef === old.telegramSubjectRef &&
        desired?.identityRef === link.identityRef &&
        desired.linkRevision === link.revision &&
        (desired.access.kind === "lifetime" ||
          (desired.access.kind === "finite" &&
            instant(desired.access.validUntil) &&
            Date.parse(desired.access.validUntil) > now))
      ) {
        const ends = [g.validUntil, desired.access.validUntil]
          .filter(Boolean)
          .sort((a, b) => Date.parse(a) - Date.parse(b));
        add("community", target.group, ends[0] ?? null);
      } else review.push("community:" + g.id);
    }
  }
  for (const r of source.reading) {
    const account = accounts.get(r.accountId),
      id = materials.get(r.materialId);
    if (
      !account ||
      !id ||
      !unique(
        source.reading,
        (x) => x.accountId === r.accountId && x.materialId === r.materialId,
      ) ||
      typeof r.isRead !== "boolean" ||
      (r.isRead ? !instant(r.readAt) : r.readAt !== null)
    ) {
      review.push("reading:" + r.accountId + "/" + r.materialId);
      continue;
    }
    if (r.isRead) reads.push({ account, id, readAt: r.readAt });
  }
  return { rights, reads, aliases, review };
}
