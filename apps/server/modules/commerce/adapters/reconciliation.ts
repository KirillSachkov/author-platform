import type { Method } from "../../../../../packages/contracts/commerce.js";
import type { Result, Review } from "./payment-event.js";
import { reconcile, verifiedNotice } from "./bank.js";
import * as db from "./database.js";

// Keep the same attempt lock until all observed payment IDs are persisted.
// Only a renewal preparing its first Init may act on a missing order.
export async function reconcileAttempt(
  id: string,
  initializeMissing?: (a: db.Attempt) => Promise<void>,
) {
  await db.observeAttempt(id, async (a) => {
    if (a.connection === "prodamus") {
      // Only a never-released URL may be abandoned after a process crash.
      if (a.status === "unknown" && !a.payment_url)
        await db.recordMissing(a, () => Promise.resolve(true));
      return;
    }
    const found = await reconcile(a, db.rememberReferences);
    if (!found) return;
    if (found === "missing") {
      if (initializeMissing) return initializeMissing(a);
      return db.recordMissing(
        a,
        async () => (await reconcile(a)) === "missing",
      );
    }
    await db.recordReconciliation(
      a,
      found.states,
      found.retry,
      found.unavailable,
    );
  });
}

export async function reconcileNext(queue: "active" | "history") {
  const next = await db.nextRecheck(queue);
  if (next) await reconcileAttempt(next.id);
}

export async function acceptNotice(method: Method, event: Result | Review) {
  return db.observeAttempt(
    event.id,
    async (a) => {
      const reference = await db.registerNotice(a, method, event);
      if (!reference) return false;
      // Incomplete refunds and transient failures can only trigger a lookup.
      if (event.status === "review") return true;
      const observed =
        reference === "check" ? await verifiedNotice(event) : undefined;
      if (reference === "check" && !observed) return false;
      // One rejected payment does not close the whole bank order.
      if (method === "tbank" && event.status === "failed") return true;
      return db.record(method, event, {
        additionalConfirmed: reference !== "original",
        observedRefund: observed?.status === "refunded",
      });
    },
    true,
  );
}
