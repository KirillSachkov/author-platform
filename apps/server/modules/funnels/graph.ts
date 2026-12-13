import type { FunnelDraft } from "../../../../packages/contracts/funnels.js";

export function validateGraph(draft: FunnelDraft): boolean {
  const steps = new Map(draft.steps.map((step) => [step.id, step]));
  if (steps.size !== draft.steps.length) return false;
  const active = new Set<string>();
  const complete = new Set<string>();
  function visit(id: string): boolean {
    if (complete.has(id)) return true;
    const step = steps.get(id);
    if (!step || active.has(id)) return false;
    if ([step.choices, step.next, step.branch].filter(Boolean).length > 1)
      return false;
    active.add(id);
    const next = step.branch
      ? [step.branch.yes, step.branch.no]
      : (step.choices?.map((choice) => choice.next) ??
        (step.next ? [step.next] : []));
    if (!next.every(visit)) return false;
    active.delete(id);
    complete.add(id);
    return true;
  }
  return visit(draft.first) && complete.size === steps.size;
}
