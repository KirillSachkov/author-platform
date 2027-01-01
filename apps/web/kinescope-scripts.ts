// The iframe SDK loads these chunks before creating the frame when the browser
// lacks a feature. Update the entry and its iframe-api polyfills together.
const release = "https://player.kinescope.io/v2.206.0/";
export const playerScript = release + "iframe.player.js";
export const playerScripts = [
  playerScript,
  ...[
    "es.30aac7d9",
    "symbol.3eb5779c",
    "explicit-resource-management.df7d4d66",
    "iterator.6468e3bd",
    "string.9c3d05b6",
    "number.b49579d0",
    "fetch.29510949",
  ].map((file) => release + "polyfills/" + file + ".js"),
].join(" ");
