import {
  guideCommand,
  guideReply,
} from "../../packages/contracts/club-guides.js";
import {
  funnelCommand,
  funnelPath,
  funnelReply,
} from "../../packages/contracts/funnels.js";
import {
  supportCommand,
  supportPath,
} from "../../packages/contracts/support.js";
import {
  parseCommandReply,
  delegatedRequestTimeout,
} from "../../packages/contracts/command-reply.js";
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
  if (process.argv[2] === "funnel" || process.argv[2] === "club") {
    const club = process.argv[2] === "club";
    const message = z
      .strictObject({
        token: z.string(),
        command: club ? guideCommand : funnelCommand,
      })
      .parse(JSON.parse(input));
    const response = await fetch(
      new URL(
        club ? "/api/v1/courses/club/guides" : funnelPath,
        "http://127.0.0.1:8080",
      ),
      {
        method: "POST",
        body: JSON.stringify(message.command),
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + message.token,
        },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    const view: unknown = await response.json();
    console.log(
      JSON.stringify(
        (club ? guideReply : funnelReply).parse({
          status: response.status,
          view,
        }),
      ),
    );
  } else {
    const support = process.argv[2] === "support";
    const programme = process.argv[2] === "programme";
    const message =
      support || programme || process.argv[2] === "material"
        ? z
            .strictObject({
              token: z.string(),
              command: support
                ? supportCommand
                : programme
                  ? programmeCommand
                  : materialCommand,
            })
            .parse(JSON.parse(input))
        : undefined;
    const token = message?.token ?? input;
    const reply = await fetch(
      new URL(
        support
          ? supportPath
          : programme
            ? "/api/v1/courses"
            : message
              ? materialPath
              : contextPath,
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
          delegatedRequestTimeout(message?.command.action, process.argv[2]),
        ),
      },
    );
    if (message) {
      const view: unknown = await reply.json();
      console.log(
        JSON.stringify(
          parseCommandReply(
            support ? "support" : programme ? "programme" : "material",
            message.command,
            { status: reply.status, view },
          ),
        ),
      );
    } else if (reply.status === 401 || reply.status === 403)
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
  }
} catch {
  process.exitCode = 1;
}
