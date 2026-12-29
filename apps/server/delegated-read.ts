import { readFileSync } from "node:fs";
import { z } from "zod";
import { authorCall } from "../../packages/contracts/author-api.js";
import { extendedClubPlans } from "../../packages/contracts/commerce.js";
import { localInvokePath } from "../../packages/contracts/author-connections.js";
import { authorCallTimeout } from "../../packages/contracts/author-reply.js";

try {
  const input = readFileSync(0, "utf8");
  const context = /^[A-Za-z0-9_-]{43}$/.test(input);
  const raw: unknown = context
    ? { token: input, call: { tool: "author_context" } }
    : JSON.parse(input);
  // An existing editor can reconnect while its host is receiving the new release.
  const legacy = process.argv[2];
  const { token, call } = legacy
    ? (() => {
        const { token, command } = z
          .strictObject({ token: z.string(), command: z.unknown() })
          .parse(raw);
        return {
          token,
          call: authorCall.parse({
            tool: legacy === "material" ? "material_draft" : legacy,
            command,
          }),
        };
      })()
    : z.strictObject({ token: z.string(), call: authorCall }).parse(raw);
  const reply = await fetch(new URL(localInvokePath, "http://127.0.0.1:8080"), {
    method: "POST",
    body: JSON.stringify({ call }),
    redirect: "error",
    headers: {
      ...extendedClubPlans,
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    signal: AbortSignal.timeout(authorCallTimeout(call)),
  });
  const view: unknown = await reply.json();
  console.log(
    JSON.stringify(
      context && !reply.ok
        ? { status: reply.status }
        : { status: reply.status, view },
    ),
  );
} catch {
  process.exitCode = 1;
}
