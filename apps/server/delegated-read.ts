import { programmeCommand } from "../../packages/contracts/programmes.js";
import { z } from "zod";
import {
  materialCommand,
  materialPath,
} from "../../packages/contracts/materials.js";
import { readFileSync } from "node:fs";
import {
  authorContext,
  contextPath,
} from "../../packages/contracts/delegation.js";

try {
  const input = readFileSync(0, "utf8");
  const programme = process.argv[2] === "programme";
  const message =
    programme || process.argv[2] === "material"
      ? z
          .strictObject({
            token: z.string(),
            command: programme ? programmeCommand : materialCommand,
          })
          .parse(JSON.parse(input))
      : undefined;
  const token = message?.token ?? input;
  const reply = await fetch(
    new URL(
      programme ? "/api/v1/courses" : message ? materialPath : contextPath,
      "http://127.0.0.1:8080",
    ),
    {
      ...(message
        ? { method: "POST", body: JSON.stringify(message.command) }
        : {}),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      redirect: "error",
      signal: AbortSignal.timeout(
        message?.command.action.startsWith("video_") ? 20000 : 5000,
      ),
    },
  );
  if (message)
    console.log(
      JSON.stringify({
        status: reply.status,
        view: z.record(z.string(), z.unknown()).parse(await reply.json()),
      }),
    );
  else if (reply.status === 401 || reply.status === 403)
    console.log(JSON.stringify({ status: reply.status }));
  else {
    if (!reply.ok) throw new Error();
    console.log(
      JSON.stringify({
        status: 200,
        view: authorContext.parse(await reply.json()),
      }),
    );
  }
} catch {
  process.exitCode = 1;
}
