const contactPrefix = "/api/v1/account/contact";
export const contactPaths = {
  begin: `${contactPrefix}/begin`,
  current: `${contactPrefix}/current`,
  next: `${contactPrefix}/next`,
  cancel: `${contactPrefix}/cancel`,
  status: `${contactPrefix}/status`,
} as const;

const contactStates = {
  [contactPaths.begin]: ["current"],
  [contactPaths.current]: ["next", "done"],
  [contactPaths.next]: ["next", "done"],
  [contactPaths.cancel]: ["cancelled"],
  [contactPaths.status]: ["current", "next", "done", "cancelled", "conflict"],
} as const;

type ContactPath = keyof typeof contactStates;
type ContactState = (typeof contactStates)[ContactPath][number];

export type ContactResult = {
  id: string;
  state: ContactState;
  botUrl?: string;
  confirmationCode?: string;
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
