import { refuseCharges } from "./adapters/card-refusals.js";
import { transaction, verifyProdamus } from "./adapters/database.js";
import { manualGrant } from "./adapters/grants.js";
import {
  supportCommand,
  type SupportCommand,
} from "../../../../packages/contracts/support.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import {
  searchStudents,
  supportContacts,
  beginRecovery,
} from "../identity/index.js";
import { listSupport, readSupport } from "./adapters/support.js";
import { preferences, changeBasis } from "./adapters/student.js";
import { studentCard, remind } from "./student.js";
export async function supportRequest(
  request: Request,
  refundPayment: (
    input: Omit<Extract<SupportCommand, { action: "refund" }>, "action">,
  ) => Promise<{ status: string } | null>,
  materials?: Parameters<typeof studentCard>[1],
) {
  const author = await authorizeAuthor(request.headers);
  if (author instanceof Response) return author;
  if (request.method !== "POST")
    return Response.json({ error: "not_found" }, { status: 404 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return Response.json({ error: "json_required" }, { status: 415 });
  const parsed = supportCommand.safeParse(await readJson(request, 65536));
  if (!parsed.success)
    return Response.json({ error: "invalid_command" }, { status: 400 });
  const c = parsed.data;
  if (c.action === "previewGrant" || c.action === "applyGrant") {
    const result = await manualGrant(c, author.accountId);
    return result
      ? Response.json(result)
      : Response.json({ error: "grant_conflict" }, { status: 409 });
  }
  if (c.action === "preferences")
    return Response.json(await preferences(c.update));
  if (c.action === "list") return Response.json(await listSupport(c));
  const missing = () => Response.json({ error: "not_found" }, { status: 404 });
  if (c.action === "refuseCharges") {
    const result = await transaction((db) =>
      refuseCharges(db, {
        author: author.accountId,
        order: c.id,
        parent: c.parent,
      }),
    );
    return result ? Response.json(result) : missing();
  }
  if (c.action === "verifyProdamus") {
    return (await verifyProdamus(author.accountId, c))
      ? Response.json({ verified: true })
      : missing();
  }
  if (c.action === "refund") {
    const result = await refundPayment({
      connection: c.connection,
      external_id: c.external_id,
    });
    return result ? Response.json(result) : missing();
  }
  if (c.action === "students")
    return Response.json(await searchStudents(c.query ?? "", c.cursor));
  if (
    c.action === "student" ||
    c.action === "grant" ||
    c.action === "revoke" ||
    c.action === "remind"
  ) {
    const account =
      c.accountId ??
      ("id" in c && c.id
        ? (await readSupport(c.id))?.order.accountId
        : undefined);
    if (!account) return missing();
    const contacts = await supportContacts(account);
    if (!contacts.email && !contacts.telegram) return missing();
    if (c.action === "student")
      return Response.json(await studentCard(account, materials));
    if (c.action === "remind") {
      const receipt = await remind(account, c);
      return receipt ? Response.json(receipt) : missing();
    }
    const basis = await changeBasis(account, c, author.accountId);
    if (basis) return Response.json(basis);
    return c.action === "grant"
      ? Response.json({ error: "preview_required" }, { status: 409 })
      : missing();
  }
  const result = c.id
    ? await readSupport(c.id, c.action === "read" && c.clubTerms)
    : null;
  if (c.action === "read")
    return result
      ? Response.json({
          ...result,
          student: await studentCard(result.order.accountId, materials),
        })
      : missing();
  const account = c.accountId ?? result?.order.accountId;
  if (!account) return missing();
  if (result && !result.order.paid)
    return Response.json({ error: "purchase_required" }, { status: 409 });
  return beginRecovery(author.accountId, account, {
    idempotencyKey: c.idempotencyKey,
    email: c.email,
    independentlyVerified: c.independentlyVerified,
  });
}
