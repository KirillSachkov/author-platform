import type { Server } from "node:net";

// Docker sends SIGTERM and kills the process ten seconds later. Node running as the
// container's first process ignores the signal without a handler, so every update used to
// wait the full ten seconds and then cut the requests still in flight. Answer them, take
// no new ones and leave.
export function drainOnStop(server: Server) {
  process.once("SIGTERM", () => {
    server.close();
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
