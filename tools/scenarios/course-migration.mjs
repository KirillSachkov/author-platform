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
function planLegacy(source, target, now) {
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
      (g.refundedAt != null && !instant(g.refundedAt)) ||
      (g.validUntil !== null && !instant(g.validUntil)) ||
      (g.revokedAt !== null && !instant(g.revokedAt))
    ) {
      review.push("grant:" + g.id);
      continue;
    }
    if (
      Date.parse(g.revokedAt) <= now ||
      Date.parse(g.refundedAt) <= now ||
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
    const grantEnd =
      [g.validUntil, g.revokedAt, g.refundedAt]
        .filter(Boolean)
        .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
    const add = (kind, id, expires = grantEnd) => {
      const right = { source: g.id, account, kind, id, expires };
      if (kind === "course") {
        if (g.source === "manual")
          right.title = "Курс по прежним условиям · Ручная выдача";
        if (g.source === "purchase")
          right.title = "Курс по прежним условиям · Покупка";
      }
      rights.push(right);
    };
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
        const ends = [grantEnd, desired.access.validUntil]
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
  return { rights, reads, aliases, review, hold: [] };
}

export function planSnapshot(source, target, now) {
  const plan = planLegacy(source, target, now);
  if (!source.transfer) return plan;
  const { cutover, participants, term = "annual" } = source.transfer;
  if (
    !["annual", "lifetime"].includes(term) ||
    !instant(cutover) ||
    new Date(cutover).toISOString() !== cutover ||
    !Array.isArray(participants) ||
    !participants.every((id) => typeof id === "string") ||
    !target.club ||
    !target.channel ||
    !target.group ||
    target.channel === target.group
  )
    throw Error("Incomplete cohort transfer settings");
  const start = Date.parse(cutover);
  if (now < start) return plan;
  const end = new Date(start);
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  // A leap-day anniversary falls on the final day of February.
  if (end.getUTCMonth() !== new Date(start).getUTCMonth()) end.setUTCDate(0);
  const expires = term === "lifetime" ? null : end.toISOString();
  const eligible = new Set(
    planLegacy(source, target, start)
      .rights.filter((r) => r.kind === "course")
      .map((r) => r.account),
  );
  const selected = new Set(participants);
  if (term === "lifetime") {
    for (const { id } of source.accounts)
      if (eligible.has(target.accounts[id]) && !selected.has(id))
        plan.review.push("missing:" + id);
  }
  for (const id of selected) {
    const account = target.accounts[id];
    if (!eligible.has(account)) {
      plan.review.push("participant:" + id);
      continue;
    }
    const blocks = target.paymentBlocks?.get(account);
    if (term === "lifetime" && blocks?.length) {
      for (const block of blocks) plan.review.push(block + ":" + id);
      plan.hold.push(id);
      continue;
    }
    const add = (kind, targetId, term, title) =>
      plan.rights.push({
        source: id,
        transfer: true,
        account,
        kind,
        id: targetId,
        expires: term,
        title,
      });
    if (term === "annual") add("course", target.course, null, "Курс");
    add(
      "club",
      target.club,
      expires,
      term === "lifetime" ? "Клуб · Бессрочный доступ" : "Клуб",
    );
    add("community", target.group, expires, "Общая группа");
    add("community", target.channel, expires, "Закрытый канал");
  }
  return plan;
}
