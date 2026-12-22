import { resolveAccount } from "../identity/index.js";
import { accountForAuthorRoute } from "../delegation/index.js";

export function catalogueAccount(headers: Headers, delegated = false) {
  return delegated ? accountForAuthorRoute(headers) : resolveAccount(headers);
}
