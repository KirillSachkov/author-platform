import {
  supportCommand,
  type SupportCommand,
} from "../../../../packages/contracts/support.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import { beginRecovery } from "../identity/index.js";
import { listSupport, readSupport } from "./adapters/support.js";
import { preferences, changeBasis } from "./adapters/student.js";
import { studentCard, remind } from "./student.js";
export async function supportRequest(
  request: Request,
  refundPayment: (
    input: Omit<Extract<SupportCommand, { action: "refund" }>, "action">,
  ) => Promise<{ status: string } | null>,
) {
  const author = await authorizeAuthor(request.headers);
  if (author instanceof Response) return author;
  if (request.method !== "POST")
    return Response.json({ error: "not_found" }, { status: 404 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = supportCommand.safeParse(await readJson(request));
  if (!parsed.success)
    return Response.json({ error: "invalid_command" }, { status: 400 });
  const c = parsed.data;
  if (c.action === "preferences")
    return Response.json(await preferences(c.update));
  if (c.action === "list") return Response.json(await listSupport(c));
  const missing = () => Response.json({ error: "not_found" }, { status: 404 });
  if (c.action === "refund") {
    const result = await refundPayment({
      connection: c.connection,
      external_id: c.external_id,
    });
    return result ? Response.json(result) : missing();
  }
  const result = await readSupport(c.id);
  if (!result) return missing();
  if (c.action === "read")
    return Response.json({
      ...result,
      student: await studentCard(result.order.accountId),
    });
  if (c.action === "grant" || c.action === "revoke") {
    const basis = await changeBasis(result.order.accountId, c);
    return basis ? Response.json(basis) : missing();
  }
  if (c.action === "remind") {
    const receipt = await remind(c);
    return receipt ? Response.json(receipt) : missing();
  }
  if (!result.order.paid)
    return Response.json({ error: "purchase_required" }, { status: 409 });
  return beginRecovery(author.accountId, result.order.accountId, {
    idempotencyKey: c.idempotencyKey,
    email: c.email,
    independentlyVerified: c.independentlyVerified,
  });
}
