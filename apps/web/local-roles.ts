import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import {
  localRolePath,
  localRolesEnabled,
  type LocalRole,
} from "../../packages/contracts/local-roles.js";

export const localRequest = new AsyncLocalStorage<boolean>();
export function allowLocalRoles(req: IncomingMessage) {
  return (
    localRolesEnabled() &&
    req.headersDistinct.host?.length === 1 &&
    /^(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(req.headers.host ?? "") &&
    !Object.keys(req.headers).some((key) =>
      /^(forwarded|via|x-real-ip|cf-connecting-ip|x-forwarded-.*)$/.test(key),
    )
  );
}

export function rolePanel(current: LocalRole) {
  if (!localRequest.getStore()) return "";
  const choice = (role: LocalRole, label: string) =>
    `<button type="button" data-local-role="${role}" aria-pressed="${role === current}">${label}</button>`;
  return `<div class="local-roles" role="group" aria-label="Роль на локальном стенде" data-role-path="${localRolePath}"><span>Локальный стенд</span><div>${choice("guest", "Гость")}${choice("buyer", "Ученик")}${choice("author", "Автор")}</div></div><script type="module" src="/local-roles.js"></script>`;
}
