/** Whom the bot may write to, for a row of funnels.contact or for a person without one.
 *  /subscribe returns those who left with /stop. */
export const reachable =
  "(subscribed_at IS NOT NULL OR unsubscribed_at IS NULL) AND blocked_at IS NULL";
