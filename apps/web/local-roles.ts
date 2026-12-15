import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import { localRolesEnabled } from "../../packages/contracts/local-roles.js";

export const localRequest = new AsyncLocalStorage<boolean>();
export function allowLocalRoles(req: IncomingMessage) {
  return (
    localRolesEnabled() &&
    req.headersDistinct.host?.length === 1 &&
    /^(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(req.headers.host ?? "") &&
    !Object.keys(req.headers).some(
      (key) => key === "forwarded" || key.startsWith("x-forwarded-"),
    )
  );
}
