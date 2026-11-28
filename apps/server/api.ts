import { createServer } from "node:http";
import { getStandSample } from "./modules/stand/index.js";

createServer((req, res) => {
  if (
    req.method !== "GET" ||
    !["/api/v1/stand", "/health"].includes(req.url ?? "")
  ) {
    res.writeHead(404).end();
    return;
  }
  void getStandSample().then(
    (sample) =>
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(sample)),
    () => res.writeHead(503).end(),
  );
}).listen(8080);
