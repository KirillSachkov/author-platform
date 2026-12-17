import type { SourceDirectory } from "../../../../packages/contracts/transfer.js";
import { transferEntry } from "../../../../packages/contracts/transfer-entry.js";
import { byKey, type Buyer } from "./directory.js";

// This is a private preview, never a delivery list for the new bot.
// A revoked or conflicting identity cannot be used to address a buyer.
export function previewTransferNotices(
  directory: SourceDirectory,
  imported: Buyer[],
  lifetime: string[],
  username: string,
) {
  const url = transferEntry(username);
  const byActor = byKey(directory.contacts, (c) => c.identity);
  const byTelegram = byKey(directory.contacts, (c) => c.telegram);
  const linked = new Set(directory.links.map((l) => l.identity));
  const known = new Set(directory.logins.map((l) => l.telegram));
  const buyers = new Map(
    imported.filter((b) => b.telegram).map((b) => [b.telegram, b.source]),
  );
  const members = new Set(lifetime);
  const groups: { members: string[]; others: string[]; excluded: number } = {
    members: [],
    others: [],
    excluded: 0,
  };
  for (const c of directory.contacts) {
    const source = buyers.get(c.telegram);
    if (
      c.bot !== directory.oldBot ||
      c.delivery !== "allowed" ||
      byActor.get(c.identity)?.length !== 1 ||
      byTelegram.get(c.telegram)?.length !== 1 ||
      (!source && (linked.has(c.identity) || known.has(c.telegram)))
    ) {
      groups.excluded++;
      continue;
    }
    if (source && members.has(source)) groups.members.push(c.identity);
    else groups.others.push(c.identity);
  }
  const message =
    "Открой новый бот в личном чате и перейди в кабинет с того же аккаунта Telegram. " +
    url;
  return {
    groups,
    members:
      "За тобой сохранён бессрочный доступ к клубу без списаний. " + message,
    others: "У нас новый бот. " + message,
    public:
      "Кабинет доступен на прежнем сайте. Снова вступать в сообщество не нужно. Если прежний бот недоступен, открой новый. " +
      url,
  };
}
