import { resourceOverview } from "./resource-overview.js";
import {
  libraryId as id,
  showcase,
  showcaseBytes,
  showcaseIndex,
  showcaseProblems,
  unicode,
  type Showcase,
} from "./showcase.js";
import { z } from "zod";

export const componentRef = z.strictObject({ bundleId: id, componentId: id });
export type ComponentRef = z.infer<typeof componentRef>;
const version = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/);
// The limit of a delivery. Clients already installed refuse a larger one.
export const clubBundleBytes = 512 * 1024;
export const libraryEditionBytes = clubBundleBytes + showcaseBytes;
const bytes = (value: string) => new TextEncoder().encode(value).length;
const text = (max: number) => unicode.max(max).regex(/\S/);
const ids = z.array(id).max(64);
const description = {
  id,
  version,
  title: text(160),
  purpose: text(1000),
  required: ids,
  optional: ids,
};
const unique = (keys: string[]) => new Set(keys).size === keys.length;
const collection = z.strictObject({
  id,
  title: description.title,
  purpose: description.purpose,
  components: ids.min(1).refine(unique),
});
const presentation = {
  collections: z
    .array(collection)
    .max(64)
    .refine((items) => unique(items.map((item) => item.id)))
    .optional(),
  introComponentId: id.optional(),
  guideComponentId: id.optional(),
};
export const resourceTag = z.enum([
  "skill",
  "pipeline",
  "tool",
  "template",
  "bundle",
]);
const tags = z.array(resourceTag).max(5).refine(unique).optional();
const step = text(8000);
const component = z.strictObject({
  ...description,
  tags,
  overview: resourceOverview.optional(),
  instructions: z.strictObject({
    explain: step,
    setup: step,
    adapt: step,
    diagnose: step,
    update: step,
  }),
  examples: z.array(step).min(1).max(16),
  files: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(160),
        data: unicode.min(1).refine((value) => bytes(value) <= 128 * 1024),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(1)
    .max(64),
});

const edition = z.strictObject({
  format: z.literal(1),
  access: z.literal("club"),
  ...description,
  ...presentation,
  required: ids.min(1),
  components: z.array(component).min(1).max(64),
  showcase: showcase.optional(),
});
export type ClubBundle = z.infer<typeof edition>;

/** What a member can receive. The showcase describes the whole edition and stays here. */
export function withoutShowcase(bundle: ClubBundle) {
  const delivered = { ...bundle };
  delete delivered.showcase;
  return delivered;
}

function validGraph(bundle: ClubBundle) {
  const { components, required, optional } = bundle;
  const byId = new Map(components.map((c) => [c.id, c]));
  if (
    (bundle.introComponentId && !required.includes(bundle.introComponentId)) ||
    (bundle.guideComponentId &&
      (!required.includes(bundle.guideComponentId) ||
        bundle.guideComponentId === bundle.introComponentId)) ||
    bundle.collections?.some((item) =>
      item.components.some((key) => !byId.has(key)),
    ) ||
    components.length > 64 ||
    byId.size !== components.length ||
    required.length + optional.length !== byId.size
  )
    return false;
  for (const item of [bundle, ...components]) {
    const links = [...item.required, ...item.optional];
    if (
      new Set(links).size !== links.length ||
      links.some((key) => !byId.has(key))
    )
      return false;
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  function visit(key: string): boolean {
    if (done.has(key)) return true;
    if (visiting.has(key)) return false;
    visiting.add(key);
    const c = byId.get(key)!;
    if (
      required.includes(key) &&
      c.required.some((dep) => !required.includes(dep))
    )
      return false;
    if (![...c.required, ...c.optional].every(visit)) return false;
    visiting.delete(key);
    done.add(key);
    return true;
  }
  return components.every((c) => visit(c.id));
}

function portableFiles(bundle: {
  components: { files: { path: string }[] }[];
}) {
  if (bundle.components.reduce((sum, c) => sum + c.files.length, 0) > 256)
    return false;
  const paths = new Map<string, string>();
  for (const component of bundle.components) {
    for (const { path } of component.files) {
      let prefix = "";
      for (const part of path.split("/")) {
        if (
          !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(part) ||
          part.endsWith(".") ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        )
          return false;
        prefix = prefix ? prefix + "/" + part : part;
        const key = prefix.toLowerCase();
        // Directories may repeat only with identical spelling. Files never repeat.
        if (paths.has(key) && paths.get(key) !== prefix) return false;
        if (prefix === path && paths.has(key)) return false;
        paths.set(key, prefix === path ? "" : prefix);
      }
    }
  }
  return true;
}

export const clubBundle = edition
  .refine(validGraph, "Некорректный состав или зависимости")
  .refine(portableFiles, "Небезопасный путь или совпадение имён файлов")
  .refine(
    (bundle) =>
      bytes(JSON.stringify(withoutShowcase(bundle))) <= clubBundleBytes,
    "Слишком большой комплект",
  )
  .refine(
    (bundle) =>
      !bundle.showcase ||
      bytes(JSON.stringify(bundle.showcase)) <= showcaseBytes,
    { path: ["showcase"], message: "Слишком большая витрина" },
  )
  .superRefine((bundle, context) => {
    if (!bundle.showcase) return;
    for (const { path, message } of showcaseProblems(bundle.showcase, bundle))
      context.addIssue({
        code: "custom",
        path: ["showcase", ...path],
        message,
      });
  });

export const clubChoice = z.strictObject({
  componentId: id.optional(),
  optional: ids,
});
export type ClubChoice = z.infer<typeof clubChoice>;

export function requiredParts<T extends { id: string; required: string[] }>(
  bundle: { components: T[] },
  roots: string[],
) {
  const byId = new Map(bundle.components.map((c) => [c.id, c]));
  const selected = new Set<string>();
  function include(key: string) {
    if (selected.has(key)) return;
    const c = byId.get(key);
    if (!c) throw new Error("Неизвестный компонент");
    selected.add(key);
    c.required.forEach(include);
  }
  roots.forEach(include);
  return {
    byId,
    include,
    selected,
    required: [...byId.keys()].filter((key) => selected.has(key)),
  };
}

export function clubComposition(bundle: LibraryOverview, choice: ClubChoice) {
  const { componentId, optional } = choice;
  const { byId, include, selected, required } = requiredParts(
    bundle,
    componentId ? [componentId] : bundle.required,
  );
  const requested = new Set(optional);
  if (
    requested.size !== optional.length ||
    optional.some((key) => selected.has(key))
  ) {
    throw new Error("Повторный выбор компонента");
  }
  if (!componentId) {
    for (const key of bundle.optional) if (requested.has(key)) include(key);
  } else {
    // Iteration also visits the newly added components and their requirements.
    for (const key of selected) {
      for (const dep of byId.get(key)!.optional)
        if (requested.has(dep)) include(dep);
    }
  }
  const available = new Set(
    componentId
      ? [...selected].flatMap((key) => byId.get(key)!.optional)
      : bundle.optional,
  );
  return { required, selected, available };
}

export const explicitChoice = z.union([
  z.strictObject({
    components: ids.min(1).refine(unique),
  }),
  z.strictObject({ whole: z.literal(true) }),
  z.strictObject({ collectionId: id }),
]);
export type ExplicitChoice = z.infer<typeof explicitChoice>;

function explicitComposition(bundle: ClubBundle, choice: ExplicitChoice) {
  if ("whole" in choice)
    return {
      required: bundle.required,
      selected: new Set(bundle.components.map((c) => c.id)),
    };
  if ("collectionId" in choice) {
    const item = bundle.collections?.find((c) => c.id === choice.collectionId);
    if (!item) throw new Error("Неизвестная подборка");
    return requiredParts(bundle, item.components);
  }
  return requiredParts(bundle, choice.components);
}

/** The system with any set of its parts. Requirements follow in the projection. */
export function systemChoice(
  {
    showcase,
    collections,
  }: Pick<ClubBundle, "collections"> & {
    showcase?: Pick<Showcase, "entries"> | undefined;
  },
  partIds: string[],
) {
  const system = showcase?.entries.find((e) => e.kind === "system");
  const parts = new Set(system?.parts.map((part) => part.collectionId));
  const chosen = new Set(partIds);
  if (!system || !chosen.size || chosen.size !== partIds.length)
    throw new Error("Некорректный выбор частей");
  const components = new Set([system.id]);
  for (const key of chosen) {
    const part = collections?.find((c) => c.id === key);
    if (!part || !parts.has(key)) throw new Error("Неизвестная часть системы");
    part.components.forEach((c) => components.add(c));
  }
  return { components: [...components] };
}

export function projectClubBundle(
  source: unknown,
  choice: unknown,
): ClubBundle {
  const bundle = withoutShowcase(clubBundle.parse(source));
  const parsed = z.union([clubChoice, explicitChoice]).parse(choice);
  const { required, selected } =
    "optional" in parsed
      ? clubComposition(bundle, parsed)
      : explicitComposition(bundle, parsed);
  if ("optional" in parsed && parsed.optional.some((key) => !selected.has(key)))
    throw new Error("Недоступное дополнение");
  if ("collectionId" in parsed) {
    bundle.collections = bundle.collections!.filter(
      (c) => c.id === parsed.collectionId,
    );
  } else if (selected.size !== bundle.components.length) {
    delete bundle.collections;
  }
  for (const key of ["introComponentId", "guideComponentId"] as const) {
    const ref = bundle[key];
    if (ref && !required.includes(ref)) delete bundle[key];
  }
  return {
    ...bundle,
    required,
    optional: bundle.components
      .map((c) => c.id)
      .filter((key) => selected.has(key) && !required.includes(key)),
    components: bundle.components
      .filter((c) => selected.has(c.id))
      .map((c) => ({
        ...c,
        optional: c.optional.filter((key) => selected.has(key)),
      })),
  };
}

export const libraryPath = "/api/v1/courses/club-library";
export const libraryCommandBytes = libraryEditionBytes + 4096;
const revision = z.int().nonnegative();
export const componentLinks = z.array(
  componentRef.extend({
    title: description.title,
    version,
    bundleTitle: description.title,
    bundleVersion: version,
  }),
);
export type ComponentLink = z.infer<typeof componentLinks>[number];
const editionKey = { id, version };
const singleTarget = z.strictObject({ ...editionKey, componentId: id });
const wholeTarget = z.strictObject({ ...editionKey, whole: z.literal(true) });
const collectionTarget = z.strictObject({ ...editionKey, collectionId: id });
const bookmarkTarget = z.union([singleTarget, wholeTarget]);
export const libraryTarget = z.union([
  singleTarget,
  wholeTarget,
  collectionTarget,
]);
export type LibraryTarget = z.infer<typeof libraryTarget>;
// The system without some of its parts. Requirements follow in the projection.
const compositionTarget = z.strictObject({
  ...editionKey,
  components: ids.min(1).refine(unique),
});
export const libraryDownload = z.union([libraryTarget, compositionTarget]);
export type LibraryDownload = z.infer<typeof libraryDownload>;
/** Why an edition was refused. The places are named, what was found there is not. */
export const privacyRefusal = z.strictObject({
  error: z.literal("personal_data"),
  places: z.array(z.strictObject({ place: z.string(), kind: z.string() })),
});
/** The same name in the reply of the server and in the browser. */
export function archiveName(target: LibraryDownload) {
  const part =
    "componentId" in target
      ? "-" + target.componentId
      : "collectionId" in target
        ? "-collection-" + target.collectionId
        : "components" in target
          ? "-selection"
          : "";
  return target.id + part + "-" + target.version + ".zip";
}
export const libraryBookmark = z.union([
  singleTarget.extend({ saved: z.boolean() }),
  wholeTarget.extend({ saved: z.boolean() }),
]);
export type LibraryBookmark = z.infer<typeof libraryBookmark>;

const change = { ...editionKey, expectedRevision: revision };
export const libraryAuthorCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("components") }),
  z.strictObject({ action: z.literal("bundles") }),
  z.strictObject({ action: z.literal("uploadBundle"), bundle: clubBundle }),
  z.strictObject({ action: z.literal("previewBundle"), ...editionKey }),
  z.strictObject({ action: z.literal("publishBundle"), ...change }),
  z.strictObject({ action: z.literal("hideBundle"), ...change }),
]);
export type LibraryAuthorCommand = z.infer<typeof libraryAuthorCommand>;
const state = { revision, active: version.nullable() };
const row = z.strictObject({
  ...editionKey,
  ...state,
  title: description.title,
});
export function parseLibraryReply(
  command: LibraryAuthorCommand,
  view: unknown,
) {
  if (command.action === "components")
    return z.strictObject({ components: componentLinks }).parse(view);
  if (command.action === "bundles")
    return z.strictObject({ editions: z.array(row) }).parse(view);
  if (command.action === "previewBundle") {
    const reply = z.strictObject({ bundle: clubBundle, ...state }).parse(view);
    if (
      reply.bundle.id !== command.id ||
      reply.bundle.version !== command.version
    )
      throw new Error("Другая редакция");
    return reply;
  }
  const result = row.parse(view);
  const target = command.action === "uploadBundle" ? command.bundle : command;
  if (
    result.id !== target.id ||
    result.version !== target.version ||
    (command.action !== "uploadBundle" &&
      (result.revision !== command.expectedRevision + 1 ||
        result.active !==
          (command.action === "publishBundle" ? command.version : null)))
  )
    throw new Error("Другая редакция");
  return result;
}

export const libraryMode = component.shape.instructions.keyof();
export const librarySelection = z.strictObject({
  ...editionKey,
  mode: libraryMode,
  choice: clubChoice,
});
export type LibrarySelection = z.infer<typeof librarySelection>;
const focus = { componentId: id.optional(), collectionId: id.optional() };
export const libraryIntent = z
  .strictObject({ ...editionKey, ...focus })
  .refine((intent) => !(intent.componentId && intent.collectionId));
export type LibraryIntent = z.infer<typeof libraryIntent>;
export const libraryOverview = edition.omit({ showcase: true }).extend({
  components: z
    .array(component.omit({ files: true }))
    .min(1)
    .max(64),
});
export const libraryFeed = z.strictObject({
  bundles: z.array(libraryOverview),
  bookmarks: z.array(bookmarkTarget),
});
export type LibraryOverview = z.infer<typeof libraryOverview>;

const publicId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const selectionReply = z.strictObject({
  selectionId: publicId,
  mode: libraryMode,
  choice: clubChoice,
  sha256: z.hash("sha256"),
  bundle: libraryOverview,
  expiresAt: z.iso.datetime(),
});
export const intentReply = selectionReply
  .pick({ selectionId: true, bundle: true, expiresAt: true })
  .extend(focus);
const requestMode = z.union([libraryMode, z.literal("dialog")]);
export const requestReply = selectionReply.extend({
  mode: requestMode,
  choice: z.union([clubChoice, explicitChoice]),
  status: z.enum(["pending", "approved"]),
});
export const libraryStart = z.strictObject({
  selectionId: publicId,
  choice: explicitChoice.optional(),
});
export const libraryReceive = z.strictObject({
  id: publicId,
  secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const libraryDecision = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("inspect"), id: publicId }),
  z.strictObject({
    action: z.literal("approve"),
    id: publicId,
    code: z.string().regex(/^\d{6}$/),
    sha256: z.hash("sha256"),
    mode: requestMode,
  }),
  z.strictObject({ action: z.enum(["deny", "cancel"]), id: publicId }),
]);
export type LibraryDecision = z.infer<typeof libraryDecision>;
export function libraryClientPath(path: string) {
  return path === libraryPath + "/start" || path === libraryPath + "/receive";
}

export const memberSearch = z.strictObject({
  query: unicode.max(160),
  after: id.optional(),
});
export const memberInspect = z.strictObject(editionKey);
const memberSelection = memberInspect.extend({ choice: explicitChoice });
export const memberGet = memberSelection.extend({
  filesApproved: z.literal(true),
});
export const memberSnapshot = memberInspect
  .extend({
    components: z
      .array(
        z.strictObject({
          ...editionKey,
          files: z
            .array(
              z.strictObject({
                path: component.shape.files.element.shape.path,
                sha256: z.hash("sha256"),
              }),
            )
            .min(1)
            .max(64),
        }),
      )
      .min(1)
      .max(64),
  })
  .refine(portableFiles, "Некорректные пути снимка")
  .refine(
    ({ components }) =>
      new Set(components.map((c) => c.id)).size === components.length,
    "Повтор компонента",
  );
export const memberCompare = memberSelection.extend({
  previous: memberSnapshot,
});
export const memberPath = libraryPath + "/mcp";
export const memberStart = z.strictObject({ id: publicId });
export const memberToken = z.strictObject({
  deviceCode: libraryReceive.shape.secret,
});
export const memberChallenge = memberToken.extend({
  code: z.string().regex(/^\d{6}$/),
  expiresAt: z.iso.datetime(),
});
export const memberCredential = z.strictObject({
  accessToken: z.string().regex(/^clm_[\w-]{43}$/),
  expiresAt: z.iso.datetime(),
});
export const memberResults = z.strictObject({
  bundles: z
    .array(
      memberInspect.extend({
        title: description.title,
        purpose: description.purpose,
      }),
    )
    .max(20),
  next: id.nullable(),
});
export const memberOutline = memberInspect.extend({
  ...description,
  ...presentation,
  components: z
    .array(
      z.strictObject({
        ...description,
        tags,
        overview: resourceOverview.optional(),
      }),
    )
    .min(1)
    .max(64),
});
export const catalogueOutline = memberOutline.extend({
  showcase: showcaseIndex.optional(),
  components: z
    .array(
      memberOutline.shape.components.element.extend({
        matched: z.array(z.string().max(160)).optional(),
      }),
    )
    .min(1)
    .max(64),
});
export const libraryCatalogue = libraryFeed.extend({
  bundles: z.array(catalogueOutline),
});
export type CatalogueBundle = z.infer<typeof catalogueOutline>;
export const libraryImage = (id: string, version: string, image: string) =>
  `${libraryPath}/image/${id}/${version}/${image}`;
export const libraryFile = component.shape.files.element;
export const readLibraryFile = z.strictObject({
  target: libraryTarget,
  path: libraryFile.shape.path,
});
export const libraryFiles = z.strictObject({
  bundle: libraryOverview,
  files: z
    .array(
      libraryFile.omit({ data: true }).extend({
        skill: z
          .strictObject({ name: text(160), description: text(4096) })
          .optional(),
      }),
    )
    .min(1)
    .max(256),
});
export const memberRead = z.discriminatedUnion("action", [
  memberSearch.extend({ action: z.literal("search") }),
  memberInspect.extend({ action: z.literal("inspect") }),
  memberGet.extend({ action: z.literal("get") }),
  memberSelection.extend({ action: z.literal("snapshot") }),
]);
export type MemberRead = z.infer<typeof memberRead>;
export const memberManagement = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create") }),
  z.strictObject({ action: z.literal("list") }),
  memberStart.extend({
    action: z.literal("approve"),
    code: memberChallenge.shape.code,
  }),
  memberStart.extend({ action: z.literal("revoke") }),
]);
export type MemberManagement = z.infer<typeof memberManagement>;
export const connectionList = z.strictObject({
  active: z.boolean(),
  connections: z.array(
    memberStart.extend({
      status: z.enum(["new", "pending", "approved", "active"]),
      expiresAt: z.iso.datetime(),
    }),
  ),
});
export function memberClientPath(path: string) {
  return ["/device", "/token", "/read", "/revoke"].some(
    (route) => memberPath + route === path,
  );
}
export function memberBearerPath(path: string) {
  return path === memberPath + "/read" || path === memberPath + "/revoke";
}
