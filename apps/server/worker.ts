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
