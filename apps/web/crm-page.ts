import type { IncomingMessage, ServerResponse } from "node:http";
import { serveBot, serveFunnelList, serveMail } from "./crm-bot-page.js";
import { serveLearning, serveMembers } from "./crm-club-page.js";
import { serveOverview } from "./crm-overview-page.js";
import { servePeople } from "./crm-people.js";
import { serveWaitlist } from "./crm-waitlist-page.js";

const pages: Record<
  string,
  (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ) => Promise<unknown> | undefined
> = {
  "/author": serveOverview,
  "/author/bot": serveBot,
  "/author/bot/funnels": serveFunnelList,
  "/author/bot/people": (req, res, url) => servePeople(req, res, url, "bot"),
  "/author/bot/mail": serveMail,
  "/author/people": (req, res, url) => servePeople(req, res, url, "site"),
  "/author/learning": serveLearning,
  "/author/members": serveMembers,
  "/author/waitlist": serveWaitlist,
};
/** The former page of the bot statistics became these sections. */
const formerStatistics = "/author/telegram-stats";
const pathOf = (req: IncomingMessage) => (req.url ?? "").split("?")[0] ?? "";
export const isCrm = (req: IncomingMessage) =>
  req.method === "GET" &&
  (pathOf(req) === formerStatistics || Object.hasOwn(pages, pathOf(req)));
export async function serveCrm(req: IncomingMessage, res: ServerResponse) {
  const path = pathOf(req);
  if (path === formerStatistics) {
    res.writeHead(302, { Location: "/author/bot/funnels" }).end();
    return;
  }
  await pages[path]!(req, res, new URL(req.url!, "http://localhost"));
}
