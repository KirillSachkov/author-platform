import type { SupportCommand } from "../../../../packages/contracts/support.js";
import { accountBasisRights } from "../access/index.js";
import { accountHistory } from "../activity/index.js";
import { supportGroups } from "../community/index.js";
import {
  withSupportContacts,
  withOwnerRecipient,
  supportContacts,
  sendTransactionalMail,
} from "../identity/index.js";
import { sendSupportTelegram } from "../../../../packages/runtime/telegram-relay.js";
import * as db from "./adapters/student.js";

export async function studentCard(account: string) {
  const [contacts, records, rights, events] = await Promise.all([
    supportContacts(account),
    db.studentRecords(account),
    accountBasisRights(account),
    accountHistory(account),
  ]);
  const bases = [
    ...records.manual.map((r) => ({ ...r, manual: true })),
    ...records.purchases.map((r) => ({ ...r, manual: false })),
  ];
  return {
    ...contacts,
    groups: await supportGroups(account, contacts.telegram),
    bases: bases.map((b) => ({
      ...b,
      rights: rights
        .filter((r) => r.id === b.id)
        .map(({ kind, target, expires, active }) => ({
          kind,
          target,
          expires,
          active,
        })),
    })),
    purchases: records.purchases.map(({ id, title }) => ({ id, title })),
    offers: records.offers,
    history: [...records.history, ...events]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, 100),
  };
}
export async function processSupportMessage(id?: string) {
  const job = await db.claimMessage(id);
  if (!job) return id ? db.messageState(id) : undefined;
  let state = "unknown";
  try {
    state = await withSupportContacts(job.account, async (contacts) => {
      const url = new URL(
        "/",
        process.env.BANK_PUBLIC_ORIGIN ||
          process.env.COMMERCE_ORIGIN ||
          process.env.RECOVERY_PUBLIC_ORIGIN,
      );
      if (job.kind === "link_email") {
        if (
          contacts.telegram ||
          !contacts.email ||
          !(await accountBasisRights(job.account)).some((r) => r.active)
        )
          return "skipped";
        else {
          const link = new URL("/account#connect-telegram", url);
          await sendTransactionalMail(
            contacts.email,
            "Подключи Telegram в кабинете",
            "Чтобы открыть свои группы, подключи Telegram в кабинете: " +
              link.href,
          );
          return "delivered";
        }
      } else if (job.kind === "group_reminder") {
        const group = (
          await supportGroups(job.account, contacts.telegram)
        ).find((g) => g.id === job.target);
        return contacts.telegram && group?.state === "outside"
          ? await sendSupportTelegram(
              job.id,
              contacts.telegram,
              `Тебе доступно сообщество «${group.title}». Открой приглашение в кабинете: ${new URL("/communities/" + group.id, url).href}`,
            )
          : "skipped";
      } else {
        const labels: Record<string, string> = {
          renewal: "Продление клуба",
          club_sale: "Покупка клуба",
          course_sale: "Покупка курса",
          delivery_failure: "Не удалось доставить напоминание ученику",
          refund_failure: "Банк отклонил возврат. Проверь платёж в поддержке",
        };
        const label = labels[job.kind];
        return withOwnerRecipient(async (recipient) =>
          recipient
            ? await sendSupportTelegram(
                job.id,
                recipient,
                `${label}: ${job.title}\nКарточка ученика: ${new URL("/author/support/" + job.order, url).href}`,
                contacts.telegram ?? undefined,
              )
            : "skipped",
        );
      }
    });
  } catch {
    state = "unknown";
  }
  return db.finishMessage(job.id, state);
}
export async function remind(c: Extract<SupportCommand, { action: "remind" }>) {
  // Replays return the original receipt, including after the student's onboarding changes.
  const row = await db.queueReminder(c.id, c.idempotencyKey, c.group);
  if (!row) return null;
  if (row.state !== "pending") return row;
  return processSupportMessage(c.idempotencyKey);
}
