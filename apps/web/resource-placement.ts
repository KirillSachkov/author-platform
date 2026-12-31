import { z } from "zod";
import { componentLinks } from "../../packages/contracts/club-library.js";
import { draft } from "../../packages/contracts/materials.js";
import { publishedResource } from "../../packages/contracts/resources.js";

const material = z.object({
  material: draft,
  resources: z.array(publishedResource).default([]),
  components: componentLinks.default([]),
});

export function placementQuery(path: string, block: string) {
  const [, course, lesson] = /^(?:\/courses\/([^/]+))?\/lessons\/([^?]+)/.exec(
    path,
  )!;
  return (
    "?" +
    new URLSearchParams({
      lesson: lesson!,
      block,
      ...(course ? { course } : {}),
      ...(path.endsWith("?received=1") ? { received: "1" } : {}),
    }).toString()
  );
}

// A placement is a reference, never a grant. Resolve the visible block and
// its exact target together from a fresh read of the published lesson.
export async function readPlacement(
  params: URLSearchParams,
  request: (path: string) => Promise<Response>,
) {
  const lesson = params.get("lesson"),
    block = params.get("block"),
    course = params.get("course");
  if (
    ![lesson, block, ...(course === null ? [] : [course])].every(
      (id) => z.uuid().safeParse(id).success,
    )
  )
    return;
  const path = (course ? "/courses/" + course : "") + "/lessons/" + lesson;
  const response = await request("/api/v1" + path + "?placement=" + block);
  if (!response.ok) return;
  const data = material.parse(await response.json());
  if (data.material.id !== lesson) return;
  const body = data.material.blocks.find((b) => b.id === block)?.body;
  if (!body) return;
  const context = {
    back: path + (params.has("received") ? "?received=1" : "") + "#" + block,
    note: body.text,
  };
  if (body.kind === "resource") {
    const resource = data.resources.find((r) => r.id === body.resourceId);
    if (resource) return { ...context, resource };
  }
  if (body.kind === "clubComponent") {
    const component = data.components.find(
      (c) => c.bundleId === body.bundleId && c.componentId === body.componentId,
    );
    if (component) return { ...context, component };
  }
  return undefined;
}
