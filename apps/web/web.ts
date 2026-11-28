import { createServer } from "node:http";
import { fetchSample } from "../../packages/contracts/stand.js";

function html(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

createServer((req, res) => {
  if (
    req.method !== "GET" ||
    !["/", "/health", "/api/v1/stand"].includes(req.url ?? "")
  ) {
    res.writeHead(404).end();
    return;
  }
  void fetchSample().then(
    (sample) => {
      if (sample.revision !== process.env.REVISION) {
        res.writeHead(503).end();
        return;
      }
      if (req.url === "/api/v1/stand") {
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(sample));
        return;
      }
      if (req.url === "/health") {
        res.writeHead(200).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(`<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Авторская платформа</title>
<style>body{font:18px/1.5 system-ui;margin:clamp(1rem,7vw,6rem);max-width:46rem;color:#202c28;background:#f7f8f4}h1{font-family:Georgia,serif;font-size:clamp(2.3rem,7vw,4rem)}code{overflow-wrap:anywhere}</style>
<main><h1>${html(sample.sample)}</h1><p>Ревизия стенда<br><code>${sample.revision}</code></p></main></html>`);
    },
    () => res.writeHead(503).end("Стенд временно недоступен"),
  );
}).listen(8080);
