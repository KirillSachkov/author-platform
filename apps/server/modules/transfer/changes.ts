import type { ProgressHandle } from "../learning/index.js";
import type { GrantHandle } from "../access/index.js";
import { planTransferChange } from "./ledger.js";
import type { Prepared } from "./snapshot.js";

export type Handle =
  | { kind: "buyer"; account: string }
  | GrantHandle
  | ProgressHandle
  | { kind: "alias"; slug: string };
export type RecordEntry = {
  id: string;
  handle: Handle;
  stamp: string;
  digest: string;
};
type Decision = ReturnType<typeof planTransferChange>;
type Proposal = { content: unknown; insert: () => Promise<string> };
export type Change = {
  id: string;
  handle: Handle;
  stamp: string | null;
  decision: Decision;
  digest: string | undefined;
  insert: (() => Promise<string>) | undefined;
};

export class Changes {
  readonly pending = new Map<string, RecordEntry>();
  readonly counts = { add: 0, replace: 0, remove: 0, same: 0, preserve: 0 };
  readonly rows: Change[] = [];
  constructor(
    private readonly prepared: Prepared,
    records: RecordEntry[],
  ) {
    for (const row of records) this.pending.set(row.id, row);
  }
  previous(handle: Handle) {
    return this.pending.get(this.prepared.hash(handle));
  }
  compare(
    handle: Handle,
    stamp: string | null,
    proposal?: Proposal,
    preserve = false,
  ) {
    const id = this.prepared.hash(handle);
    const old = this.pending.get(id);
    this.pending.delete(id);
    const digest = proposal ? this.prepared.hash(proposal.content) : undefined;
    const decision = preserve
      ? "preserve"
      : planTransferChange(old, stamp, digest);
    this.counts[decision]++;
    this.rows.push({
      id,
      handle,
      stamp,
      digest,
      decision,
      insert: proposal?.insert,
    });
    return decision;
  }
}
