import { coursesReady } from "./modules/catalogue/index.js";
import { processPurchases as processQueue } from "./modules/commerce/index.js";

// The worker and stand scenarios use the same cross-module wiring as checkout.
export function processPurchases() {
  return processQueue(coursesReady);
}
