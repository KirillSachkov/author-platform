import { activity } from "../learning/index.js";
import { publishedMaterialTitles } from "../materials/index.js";
import type { SupportCommand } from "../../../../packages/contracts/support.js";
import {
  botMessage,
  rich,
} from "../../../../packages/contracts/telegram-format.js";
import { connectTelegramRoute } from "../../../../packages/contracts/telegram.js";
import { accountAccessBases } from "../access/index.js";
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

export async function studentCard(
  account: string,
  readMaterials?: (
    account: string,
  ) => Promise<{ id: string; title: string; sources: string[] }[]>,
) {
  const [contacts, records, rights, events, progress] = await Promise.all([
    supportContacts(account),
    db.studentRecords(account),
    accountAccessBases(account),
    accountHistory(account),
    activity(account),
  ]);
  const titles = new Map(
    (await publishedMaterialTitles(progress.map((p) => p.material))).map(
      (m) => [m.id, m.title],
    ),
  );
  const paid = new Map(
    rights.filter((b) => b.source === "purchase").map((b) => [b.id, b]),
  );
  const orders = [
    ...records.manual.map((r) => ({ ...r, manual: true })),
    ...records.purchases.map((r) => ({ ...r, manual: false })),
  ];
  const bases = orders.map((order) => {
    const basis = paid.get(order.id);
    paid.delete(order.id);
    return { ...order, rights: basis?.rights ?? [] };
  });
  return {
    ...contacts,
    materials: await readMaterials?.(account),
    payments: records.payments,
    subscriptions: records.subscriptions,
    changes: records.changes,
    progress: progress.map(({ material, completed }) => ({
      material,
      completed,
      title: titles.get(material) ?? material,
    })),
    groups: await supportGroups(account, contacts.telegram),
    bases: [
      ...bases,
      ...Array.from(paid.values(), ({ id, title, revoked, rights }) => ({
        id,
        title,
        revoked,
        rights,
        manual: false,
      })),
      ...rights
        .filter((b) => b.source !== "purchase")
        .map((b) => ({ ...b, manual: false })),
    ],
    purchases: records.purchases.map(({ id, title }) => ({ id, title })),
    offers: records.offers,
    history: [...records.history, ...events]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, 100),
  };
}
export async function processSupportMessage(id?: string) {
  return db.dispatchMessage(id, async (job) => {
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
            !(await accountAccessBases(job.account)).some((b) =>
              b.rights.some((r) => r.active),
            )
          )
            return "skipped";
          else {
            const link = new URL(connectTelegramRoute, url);
            await sendTransactionalMail(contacts.email, {
              subject: "Подключи Telegram в кабинете",
              parts: [
                "Подключи Telegram, и откроются твои группы.",
                {
                  button: { label: "Подключить Telegram", url: link.href },
                },
              ],
            });
            return "delivered";
          }
        } else if (job.kind === "group_reminder") {
          const group = (
            await supportGroups(
              job.account,
              contacts.telegram,
              job.target ?? undefined,
            )
          ).find((g) => g.id === job.target);
          return contacts.telegram && group?.state === "outside"
            ? await sendSupportTelegram(
                job.id,
                contacts.telegram,
                botMessage(
                  `Тебе доступно сообщество «${group.title}»`,
                  [rich`Приглашение ждёт в кабинете.`],
                  [
                    {
                      label: "Открыть приглашение",
                      url: new URL("/communities/" + group.id, url).href,
                    },
                  ],
                ),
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
          const label = labels[job.kind] ?? job.kind;
          return withOwnerRecipient(async (recipient) =>
            recipient
              ? await sendSupportTelegram(
                  job.id,
                  recipient,
                  botMessage(
                    label,
                    [rich`${job.title}`],
                    [
                      {
                        label: "Карточка ученика",
                        url: new URL(
                          job.order
                            ? "/author/support/" + job.order
                            : "/author/support/students/" +
                                encodeURIComponent(job.account),
                          url,
                        ).href,
                      },
                    ],
                  ),
                  contacts.telegram ?? undefined,
                )
              : "skipped",
          );
        }
      });
    } catch {
      state = "unknown";
    }
    return state;
  });
}
export async function remind(
  account: string,
  c: Extract<SupportCommand, { action: "remind" }>,
) {
  // Replays return the original receipt, including after the student's onboarding changes.
  const row = await db.queueReminder(account, c.id, c.idempotencyKey, c.group);
  if (!row) return null;
  if (row.state !== "pending" && row.state !== "unknown") return row;
  return processSupportMessage(c.idempotencyKey);
}
