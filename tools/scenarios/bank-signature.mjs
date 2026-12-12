import { createHash } from "node:crypto";

// Independent of the commerce adapter. Shared only by synthetic bank servers.
export function bankSignature(body) {
  const fields = { ...body, Password: process.env.TBANK_PASSWORD };
  delete fields.Token;
  return createHash("sha256")
    .update(
      Object.keys(fields)
        .sort()
        .filter((k) => typeof fields[k] !== "object")
        .map((k) => fields[k])
        .join(""),
    )
    .digest("hex");
}
