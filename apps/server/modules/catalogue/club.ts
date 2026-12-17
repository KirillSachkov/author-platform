import {
  clubRights,
  clubSelections,
  changeSelection,
} from "../access/index.js";
import { accountForAuthorRoute } from "../delegation/index.js";
import { publishedMaterialTitles } from "../materials/index.js";
import { courses, materialCategories } from "./adapters/database.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  clubView,
  selectionCommand,
} from "../../../../packages/contracts/club.js";

export async function handleClub(req: Request) {
  const account = await accountForAuthorRoute(req.headers);
  if (!account)
    return Response.json({ error: "sign_in_required" }, { status: 401 });
  const author = account.role === "author";
  if (req.method === "POST" && !author)
    return Response.json({ error: "author_required" }, { status: 403 });
  const rights = await clubRights(account.accountId);
  const entries = author ? await clubSelections() : rights.entries;
  const programmes = await courses(false);
  const materials = await publishedMaterialTitles(
    author
      ? null
      : entries.filter((e) => e.kind === "material").map((e) => e.id),
  );
  const published = [
    ...programmes.map((c) => ({ kind: "course" as const, ...c })),
    ...materials.map(({ id, title }) => ({
      kind: "material" as const,
      id,
      title,
    })),
  ];
  if (req.method === "POST") {
    const cmd = selectionCommand.safeParse(await readJson(req, 4096));
    if (!cmd.success)
      return Response.json({ error: "invalid_command" }, { status: 400 });
    const { kind, id, action } = cmd.data;
    if (!published.some((e) => e.kind === kind && e.id === id))
      return Response.json({ error: "unpublished" }, { status: 404 });
    await changeSelection(kind, id, action);
    return Response.json({ ok: true });
  }
  if (req.method !== "GET") return new Response(null, { status: 405 });
  const categories = await materialCategories(materials.map((m) => m.id));
  const items = published.flatMap((p) => {
    const e = entries.find((e) => e.kind === p.kind && e.id === p.id);
    return e || author
      ? [
          {
            ...p,
            category:
              p.kind === "material" ? (categories.get(p.id) ?? null) : null,
            state: e ? (e.archived ? "archived" : "included") : "available",
          },
        ]
      : [];
  });
  return Response.json(
    clubView.parse({
      author,
      ...(rights.lifetime ? { lifetime: true } : {}),
      previous: rights.previous?.toISOString() ?? null,
      expires: rights.expires?.toISOString() ?? null,
      items,
    }),
  );
}
