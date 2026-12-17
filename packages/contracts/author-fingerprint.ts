import type { Installation } from "./author-connections.js";

// A remote credential must never hash to a legacy stand credential.
export async function remoteFingerprint(
  { installation, environment }: Installation,
  token: string,
) {
  const input = new TextEncoder().encode(
    ["author-client-v1", environment, installation, token].join("\0"),
  );
  const digest = await crypto.subtle.digest("SHA-256", input);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
