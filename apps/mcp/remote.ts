import { request } from "node:https";
import type { RemoteConnection } from "./connection.js";
import type { AuthorCall } from "../../packages/contracts/author-api.js";
import { extendedClubPlans } from "../../packages/contracts/commerce.js";
import {
  authorCallTimeout,
  parseAuthorReply,
} from "../../packages/contracts/author-reply.js";
import {
  installation,
  endpointPath,
  invokePath,
  invocationBytes,
  remoteOrigin,
} from "../../packages/contracts/author-connections.js";

// Never forward a credential across redirects, including redirects on the same host.
function exchange(
  origin: string,
  operation?: { token: string; body: string; timeout: number },
) {
  return new Promise<{ status: number; view: unknown }>((resolve, reject) => {
    const failed = () => reject(new Error("Author connection failed"));
    const req = request(
      new URL(operation ? invokePath : endpointPath, origin),
      {
        method: operation ? "POST" : "GET",
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        signal: AbortSignal.timeout(operation?.timeout ?? 5000),
        headers: operation
          ? {
              ...extendedClubPlans,
              "content-type": "application/json",
              authorization: "Bearer remote-" + operation.token,
              "content-length": Buffer.byteLength(operation.body),
            }
          : {},
      },
      (reply) => {
        const status = reply.statusCode ?? 0;
        if (
          status < 200 ||
          status >= 600 ||
          (status >= 300 && status < 400) ||
          reply.headers["set-cookie"] ||
          reply.headers["content-type"]?.split(";")[0] !== "application/json"
        ) {
          reply.destroy();
          return failed();
        }
        const chunks: Buffer[] = [];
        let length = 0;
        reply.on("data", (chunk: Buffer) => {
          length += chunk.byteLength;
          if (length > (operation ? 32 * 1024 * 1024 : 4096)) {
            reply.destroy();
            failed();
            return;
          }
          chunks.push(chunk);
        });
        reply.on("error", failed);
        reply.on("end", () => {
          try {
            const view: unknown = JSON.parse(
              Buffer.concat(chunks).toString("utf8"),
            );
            resolve({ status, view });
          } catch {
            failed();
          }
        });
      },
    );
    req.on("error", failed);
    req.end(operation?.body);
  });
}
export async function invokeRemote(
  connection: RemoteConnection,
  call: AuthorCall,
) {
  const origin = remoteOrigin.parse(connection.origin);
  const target = {
    installation: connection.installation,
    environment: connection.environment,
  };
  const body = JSON.stringify({ ...target, call });
  if (Buffer.byteLength(body) > invocationBytes)
    throw new Error("Request too large");
  const first = await exchange(origin);
  const endpoint = installation.parse(first.view);
  if (
    first.status !== 200 ||
    endpoint.environment !== target.environment ||
    endpoint.installation !== target.installation
  )
    throw new Error("Different installation");
  const reply = await exchange(origin, {
    token: connection.token,
    body,
    timeout: authorCallTimeout(call) + 3000,
  });
  const result = parseAuthorReply(call, reply);
  if (result.status === 200) {
    const { view } = result;
    if (
      call.tool === "author_context" &&
      (view.installation !== target.installation || view.connected !== true)
    )
      throw new Error("Different author context");
    if (
      call.tool === "settings" &&
      call.command.action === "connection" &&
      (view.environment !== target.environment ||
        view.installation !== target.installation)
    )
      throw new Error("Different connection");
  }
  return result;
}
