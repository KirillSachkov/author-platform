import { createServer } from "node:http";
import { fetchSample } from "../contracts/stand.js";
import { drainOnStop } from "./shutdown.js";

export function serveReadiness() {
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/health") {
      res.writeHead(404).end();
      return;
    }
    void fetchSample().then(
      (sample) =>
        res
          .writeHead(sample.revision === process.env.REVISION ? 200 : 503)
          .end(),
      () => res.writeHead(503).end(),
    );
  });
  drainOnStop(server);
  server.listen(8080);
}
