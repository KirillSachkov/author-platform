import { serveReadiness } from "../../packages/runtime/readiness.js";
serveReadiness();

import { deliverContactNotification } from "./modules/identity/index.js";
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
