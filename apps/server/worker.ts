import {
  processLostMemberships,
  processManagedMembership,
  processCommunityRequest,
  processGreeting,
} from "./modules/community/index.js";
import {
  processClubReminder,
  processClubWelcome,
} from "./modules/commerce/index.js";
import { processPurchases } from "./purchases.js";
import { serveReadiness } from "../../packages/runtime/readiness.js";
import {
  deliverContactNotification,
  removeExpiredSessions,
} from "./modules/identity/index.js";

serveReadiness();

function deliverPendingMail() {
  deliverContactNotification().then(scheduleMail, () => {
    console.error("Contact notification queue unavailable");
    scheduleMail();
  });
}
function scheduleMail() {
  setTimeout(deliverPendingMail, 5000).unref();
}
deliverPendingMail();

// An expired session opens nothing. Its row only holds a person's trace and slows the table.
function forgetSessions() {
  removeExpiredSessions().catch(() =>
    console.error("Expired sessions were not removed"),
  );
}
forgetSessions();
setInterval(forgetSessions, 60 * 60 * 1000).unref();

function pollPurchases() {
  processPurchases().then(schedulePurchases, schedulePurchases);
}
function schedulePurchases() {
  setTimeout(pollPurchases, 2000).unref();
}
pollPurchases();

// Messages to buyers. Neither payments nor admission wait for them.
function pollMessages(run: () => Promise<unknown>, delayed: string) {
  const schedule = () =>
    setTimeout(() => pollMessages(run, delayed), 2000).unref();
  run().then(schedule, () => {
    console.error(delayed);
    schedule();
  });
}
pollMessages(processClubWelcome, "Club welcome delayed");
pollMessages(processClubReminder, "Community reminder delayed");
pollMessages(processGreeting, "Community greeting delayed");

function pollCommunity() {
  const schedule = () => setTimeout(pollCommunity, 1500).unref();
  Promise.all([processCommunityRequest(), processLostMemberships()]).then(
    schedule,
    () => {
      console.error("Community admission delayed");
      schedule();
    },
  );
}
pollCommunity();

// Drain due admissions independently of pending join requests and contact changes.
function pollManagedMembership() {
  const schedule = (due: boolean) =>
    setTimeout(pollManagedMembership, due ? 0 : 1500).unref();
  processManagedMembership().then(schedule, () => {
    console.error("Managed membership reconciliation delayed");
    schedule(false);
  });
}
pollManagedMembership();

import {
  dispatchWindowNotice,
  releaseWaitingMembers,
} from "./modules/commerce/index.js";
import { stoppedBot } from "./modules/funnels/index.js";
function pollWindows() {
  const schedule = (busy: boolean) =>
    setTimeout(pollWindows, busy ? 100 : 5000).unref();
  dispatchWindowNotice(stoppedBot).then(schedule, () => {
    console.error("Delivery about club sales delayed");
    schedule(false);
  });
}
pollWindows();
setInterval(() => {
  releaseWaitingMembers().catch(() =>
    console.error("Members were not released from the waitlist"),
  );
}, 60 * 1000).unref();
