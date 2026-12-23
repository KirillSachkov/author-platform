import {
  processLostMemberships,
  processManagedMembership,
  processCommunityRequest,
} from "./modules/community/index.js";
import { processClubWelcome } from "./modules/commerce/index.js";
import { processPurchases } from "./purchases.js";
import { serveReadiness } from "../../packages/runtime/readiness.js";
import { deliverContactNotification } from "./modules/identity/index.js";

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

function pollPurchases() {
  processPurchases().then(schedulePurchases, schedulePurchases);
}
function schedulePurchases() {
  setTimeout(pollPurchases, 2000).unref();
}
pollPurchases();

function pollWelcomes() {
  const schedule = () => setTimeout(pollWelcomes, 2000).unref();
  processClubWelcome().then(schedule, () => {
    console.error("Club welcome delayed");
    schedule();
  });
}
pollWelcomes();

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

import { dispatchWorkshopNotice } from "./modules/funnels/index.js";
function pollWorkshops() {
  const schedule = (busy: boolean) =>
    setTimeout(pollWorkshops, busy ? 100 : 5000).unref();
  dispatchWorkshopNotice().then(schedule, () => {
    console.error("Workshop delivery delayed");
    schedule(false);
  });
}
pollWorkshops();
