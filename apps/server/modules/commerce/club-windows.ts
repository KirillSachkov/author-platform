import type {
  ClubWindowsCommand,
  ClubWindowsState,
} from "../../../../packages/contracts/club-windows.js";
import {
  adoptScheduleFor,
  changeWindows,
  windowsState,
} from "./adapters/club-windows.js";
import { db, transaction } from "./adapters/database.js";
import { changeMessages, trialMessages } from "./adapters/window-messages.js";
import { windowStatistics } from "./adapters/window-statistics.js";
import { Refusal, type Actor } from "./enrollment.js";

/** A link that opens the invitation in the chat and remembers where the person came from. */
export function waitlistUrl(source: string) {
  const name = process.env.TELEGRAM_BOT_USERNAME;
  const url = new URL(
    name
      ? "https://t.me/" + encodeURIComponent(name)
      : "https://telegram.invalid/author_platform_bot",
  );
  url.searchParams.set("start", "w_" + source);
  return url.href;
}

/** Leaves the transaction with an answer and without its changes. */
class Preview extends Error {
  constructor(readonly state: ClubWindowsState) {
    super("Preview");
  }
}

async function run(command: ClubWindowsCommand, actor: Actor) {
  switch (command.action) {
    case "state":
      return windowsState(db);
    case "statistics":
      return windowStatistics(db, command);
    case "link":
      return { source: command.source, url: waitlistUrl(command.source) };
    case "testMessages":
      return trialMessages(command, actor);
    case "saveMessages":
      return transaction(async (c) => {
        await adoptScheduleFor(c, command.window, actor.accountId);
        await changeMessages(c, command, actor);
        return windowsState(c);
      });
    case "reviewMessages":
    case "confirmMessages":
    case "cancelMessages":
      return transaction(
        async (c) =>
          (await changeMessages(c, command, actor)) ?? (await windowsState(c)),
      );
    default:
      return transaction(async (c) => {
        const state = await changeWindows(c, command, actor);
        if (command.preview) throw new Preview(state);
        return state;
      });
  }
}

export async function handleWindows(command: ClubWindowsCommand, actor: Actor) {
  try {
    return Response.json(await run(command, actor));
  } catch (error) {
    if (error instanceof Preview) return Response.json(error.state);
    if (!(error instanceof Refusal)) throw error;
    return Response.json({ error: error.code }, { status: error.status });
  }
}
