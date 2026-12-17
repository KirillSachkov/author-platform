const contactPrefix = "/api/v1/account/contact";
export const contactPaths = {
  begin: `${contactPrefix}/begin`,
  current: `${contactPrefix}/current`,
  next: `${contactPrefix}/next`,
  merge: `${contactPrefix}/merge`,
  cancel: `${contactPrefix}/cancel`,
  status: `${contactPrefix}/status`,
} as const;

const contactStates = {
  [contactPaths.begin]: ["current"],
  [contactPaths.current]: ["next", "done"],
  [contactPaths.next]: ["done", "review"],
  [contactPaths.merge]: ["merged"],
  [contactPaths.cancel]: ["cancelled"],
  [contactPaths.status]: [
    "current",
    "next",
    "review",
    "done",
    "merged",
    "cancelled",
    "conflict",
  ],
} as const;

type ContactPath = keyof typeof contactStates;
type ContactState = (typeof contactStates)[ContactPath][number];

export type MergePreview = {
  email: string;
  telegramId: string;
  purchases: number;
  payments: number;
  rights: number;
  lessons: number;
  bookmarks: number;
  renewals: number;
};
export type ContactResult = {
  id: string;
  state: ContactState;
  botUrl?: string;
  confirmationCode?: string;
  preview?: MergePreview;
  confirmation?: string;
};

type ContactResponse =
  { ok: true; body: ContactResult } | { ok: false; body: { error: string } };

const uuid =
  /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

export function isContactPath(path: string | undefined): path is ContactPath {
  return path !== undefined && Object.hasOwn(contactStates, path);
}

function isContactState(
  path: ContactPath,
  state: unknown,
): state is ContactState {
  return contactStates[path].some((allowed) => allowed === state);
}

export const validEmail = (value: string) =>
  value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function readPreview(value: unknown): MergePreview {
  if (
    !value ||
    typeof value !== "object" ||
    !("email" in value) ||
    typeof value.email !== "string" ||
    !validEmail(value.email) ||
    !("telegramId" in value) ||
    typeof value.telegramId !== "string" ||
    !/^[1-9]\d{0,15}$/.test(value.telegramId)
  )
    throw new TypeError("Invalid merge contacts");
  function count(key: string) {
    const n: unknown = (value as Record<string, unknown>)[key];
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
      throw new TypeError("Invalid merge count");
    return n;
  }
  return {
    email: value.email,
    telegramId: value.telegramId,
    purchases: count("purchases"),
    payments: count("payments"),
    rights: count("rights"),
    lessons: count("lessons"),
    bookmarks: count("bookmarks"),
    renewals: count("renewals"),
  };
}

export function parseContactResponse(
  path: ContactPath,
  status: number,
  value: unknown,
): ContactResponse {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("Invalid contact response");
  }
  if (status !== 200) {
    if (
      !("error" in value) ||
      typeof value.error !== "string" ||
      !value.error
    ) {
      throw new TypeError("Invalid contact error");
    }
    return { ok: false, body: { error: value.error } };
  }
  if (
    !("id" in value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    !("state" in value) ||
    !isContactState(path, value.state)
  ) {
    throw new TypeError("Invalid contact result");
  }
  const body: ContactResult = { id: value.id, state: value.state };
  if (value.state === "review") {
    if (
      !("preview" in value) ||
      !("confirmation" in value) ||
      typeof value.confirmation !== "string" ||
      !uuid.test(value.confirmation) ||
      "botUrl" in value ||
      "confirmationCode" in value
    )
      throw new TypeError("Invalid merge review");
    body.preview = readPreview(value.preview);
    body.confirmation = value.confirmation;
  }
  if ("botUrl" in value !== "confirmationCode" in value)
    throw new TypeError("Incomplete contact bot destination");
  if ("botUrl" in value) {
    if (typeof value.botUrl !== "string") {
      throw new TypeError("Invalid contact bot URL");
    }
    new URL(value.botUrl);
    body.botUrl = value.botUrl;
  }
  if ("confirmationCode" in value) {
    if (
      typeof value.confirmationCode !== "string" ||
      !/^[a-f0-9]{8}$/.test(value.confirmationCode)
    ) {
      throw new TypeError("Invalid contact confirmation code");
    }
    body.confirmationCode = value.confirmationCode;
  }
  return { ok: true, body };
}
