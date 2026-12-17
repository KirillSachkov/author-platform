// A target row with a different stamp is a local decision, even if its
// visible value is unchanged. Absence can mean the learner removed a bookmark.
export function planTransferChange(
  previous: { stamp: string; digest: string } | undefined,
  actual: string | null,
  proposed: string | undefined,
) {
  if (!previous) {
    if (proposed === undefined) return "same";
    return actual === null ? "add" : "preserve";
  }
  if (previous.stamp !== actual) return "preserve";
  if (proposed === undefined) return "remove";
  return proposed === previous.digest ? "same" : "replace";
}
