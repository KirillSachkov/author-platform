import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface Asset {
  file: string;
  type: string;
  version: string;
  packed: boolean;
  // Shared modules this script imports, directly or through one another.
  parts?: string[];
}
const folder = new URL("../../browser/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, folder));
const assets = new Map(
  Object.entries(
    JSON.parse(read("manifest.json").toString("utf8")) as Record<string, Asset>,
  ).map(([route, asset]) => [
    route,
    {
      ...asset,
      bytes: read(asset.file),
      br: asset.packed ? read(asset.file + ".br") : undefined,
      gzip: asset.packed ? read(asset.file + ".gz") : undefined,
    },
  ]),
);
// One mark for all files of a build. A page opened inside another one runs the scripts
// already loaded, so both must come from the same build.
const release = createHash("sha256")
  .update([...assets.values()].map((asset) => asset.version).join())
  .digest("base64url");
export const releaseMark = `<meta name="release" content="${release}">`;
function find(route: string) {
  const asset = assets.get(route);
  if (!asset) throw new Error("Unknown asset " + route);
  return asset;
}
// The version makes the address of a file change with its content, so the browser keeps
// the file for good and asks for nothing on the next page.
export const assetUrl = (route: string) => route + "?v=" + find(route).version;
export const moduleScript = (route: string) =>
  `<script type="module" src="${assetUrl(route)}"></script>`;
// The head names the scripts at the end of the page and all their parts. Otherwise the
// browser learns about them later, and the buttons wait.
export const moduleParts = (routes: string[]) =>
  [
    ...new Set(
      routes.flatMap((route) => [
        assetUrl(route),
        ...(find(route).parts ?? []),
      ]),
    ),
  ]
    .map((part) => `<link rel="modulepreload" href="${part}">`)
    .join("");
export const styleLink = (route: string) =>
  `<link rel="preload" as="font" type="font/woff2" href="${assetUrl("/fonts/manrope.woff2")}" crossorigin><link rel="stylesheet" href="${assetUrl(route)}">`;
export const themeScript = () =>
  `<script src="${assetUrl("/cabinet-theme.js")}"></script>`;

export function serveAsset(req: IncomingMessage, res: ServerResponse) {
  const [route = "", query] = (req.url ?? "").split("?");
  const asset = req.method === "GET" && assets.get(route);
  if (!asset || (query !== undefined && !/^v=[\w-]*$/.test(query)))
    return false;
  const accepted = String(req.headers["accept-encoding"] ?? "");
  const encoding = (["br", "gzip"] as const).find(
    (name) =>
      asset[name] &&
      new RegExp(`\\b${name}\\b(?!\\s*;\\s*q=0(?:\\.0*)?(?:,|\\s|$))`).test(
        accepted,
      ),
  );
  // Each packing is a different answer and has its own mark.
  const tag = `"${asset.version}${encoding ? "-" + encoding : ""}"`;
  const lasting = query === "v=" + asset.version || route.startsWith("/chunk-");
  res.setHeader("ETag", tag);
  res.setHeader(
    "Cache-Control",
    lasting ? "public, max-age=31536000, immutable" : "no-cache",
  );
  if (asset.packed) res.setHeader("Vary", "Accept-Encoding");
  if (
    req.headers["if-none-match"]
      ?.split(",")
      .some(
        (value) =>
          value.trim().replace(/^W\//, "") === tag || value.trim() === "*",
      )
  ) {
    res.writeHead(304).end();
    return true;
  }
  const body = (encoding && asset[encoding]) ?? asset.bytes;
  if (encoding) res.setHeader("Content-Encoding", encoding);
  res
    .writeHead(200, {
      "Content-Type": asset.type,
      "Content-Length": body.length,
      "X-Content-Type-Options": "nosniff",
    })
    .end(body);
  return true;
}
