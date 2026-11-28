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
