import type { PoolClient } from "pg";
import { waitlistNotice } from "../../../../../packages/contracts/club-windows.js";
import type {
  FunnelDelivery,
  FunnelEvent,
  WaitlistButton,
} from "../../../../../packages/contracts/funnels.js";
import {
  clubMessage,
  waitlistInChat,
  type WaitlistPlace,
} from "../../commerce/index.js";

type Reply = Pick<FunnelDelivery, "text" | "buttons" | "waitlist">;

/** What a person sees about the waitlist. Joining is always one tap below the notice. */
function screen(place: WaitlistPlace, source: string | undefined): Reply {
  const button = (
    step: WaitlistButton["step"],
    label: string,
  ): WaitlistButton => ({
    step,
    label,
    ...(step === "join" ? { edition: waitlistNotice.edition } : {}),
    ...(source ? { source } : {}),
  });
  const leave = button("leave", "Выйти из листа");
  if (place.member) return clubMessage("Ты уже в клубе.", "Открыть клуб");
  if (place.mode === "open")
    return {
      ...clubMessage("Продажи клуба открыты.", "Открыть клуб"),
      ...(place.waiting ? { waitlist: leave } : {}),
    };
  if (place.waiting)
    return place.notices
      ? {
          text: "Ты в листе ожидания клуба. Напишу сюда, когда откроются продажи.",
          waitlist: leave,
        }
      : {
          text:
            "Ты в листе ожидания клуба, но сообщения отключены командой /stop.\n\n" +
            waitlistNotice.bot,
          waitlist: button("join", "Получать сообщения"),
        };
  if (place.mode === "closed")
    return { text: "Набор в клуб сейчас закрыт, запись в лист не ведётся." };
  return {
    text:
      (place.invitation ??
        "Продажи клуба сейчас закрыты. Можно записаться в лист ожидания.") +
      "\n\n" +
      waitlistNotice.bot,
    waitlist: button("join", "Записаться"),
  };
}

export async function answerWaitlist(
  db: PoolClient,
  account: string | undefined,
  event: Extract<FunnelEvent, { action: "waitlist" }>,
): Promise<Reply> {
  const { step, source, edition, telegramId } = event;
  const place = await waitlistInChat(
    db,
    telegramId,
    account,
    step === "join"
      ? { action: "join", edition: edition ?? 0, source: source ?? null }
      : { action: step === "leave" ? "leave" : "show" },
  );
  if (step === "leave")
    return {
      text: "Запись отменена. Сообщений об открытии продаж не будет.",
      ...(place.mode === "waitlist"
        ? { waitlist: { step: "show", label: "Записаться снова" } }
        : {}),
    };
  const reply = screen(place, source);
  return step === "join" && place.notices && place.mode !== "open"
    ? { ...reply, text: "Готово. " + reply.text }
    : reply;
}

/** /subscribe returns every message of the bot, those about sales too. */
export async function resumeWaitlist(
  db: PoolClient,
  telegram: string,
  account: string | undefined,
) {
  await waitlistInChat(db, telegram, account, { action: "resume" });
}

/** Stopping the bot ends the messages about sales too. The place in the list stays. */
export async function stopWaitlist(
  db: PoolClient,
  telegram: string,
  account: string | undefined,
) {
  const place = await waitlistInChat(db, telegram, account, { action: "stop" });
  return (
    "Рассылка отключена." +
    (place.waiting
      ? " Сообщений о продажах клуба тоже не будет. Место в листе ожидания сохранено."
      : "")
  );
}
