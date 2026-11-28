import { readFileSync } from "node:fs";
import {
  authorContext,
  contextPath,
} from "../../packages/contracts/delegation.js";

try {
  const token = readFileSync(0, "utf8");
  const reply = await fetch(new URL(contextPath, "http://127.0.0.1:8080"), {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (reply.status === 401 || reply.status === 403)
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
