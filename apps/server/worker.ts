import {
  processLostMemberships,
  processClubMembership,
  processCommunityRequest,
} from "./modules/community/index.js";
import { processPurchases } from "./modules/commerce/index.js";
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
function pollClubMembership() {
  const schedule = (due: boolean) =>
    setTimeout(pollClubMembership, due ? 0 : 1500).unref();
  processClubMembership().then(schedule, () => {
    console.error("Club membership reconciliation delayed");
    schedule(false);
  });
}
pollClubMembership();
