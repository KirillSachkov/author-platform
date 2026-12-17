import {
  knowledgeView,
  libraryView,
} from "../../packages/contracts/learning.js";

export async function knowledgeCards(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/courses/knowledge", process.env.API_URL),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  ).catch(() => null);
  const parsed = knowledgeView.safeParse(
    reply?.ok ? await reply.json().catch(() => null) : null,
  );
  return parsed.success ? parsed.data.cards : [];
}

export async function readLibrary(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/courses/knowledge?author=1", process.env.API_URL),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  );
  if (!reply.ok) throw new Error("Knowledge unavailable");
  return libraryView.parse(await reply.json()).cards;
}
