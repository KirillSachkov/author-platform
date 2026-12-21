import assert from "node:assert/strict";
import { test } from "node:test";

await test("an imported replay is labelled as a recording instead of reading time", async () => {
  const id = "00000000-0000-4000-8000-000000000022";
  const publishedAt = "2026-12-01T10:00:00.000Z";
  process.env.STAND_SERVER_PREVIEW = "1";
  process.env.STAND_RECORDING_LINKS = JSON.stringify({
    [id]: {
      material: id,
      publishedAt,
      url: "https://example.org/lesson",
      digest: "0".repeat(64),
      chapters: [],
      seconds: 125,
    },
  });
  const { materialCard, cardLabel } =
    await import("../apps/web/course-cards.js");
  const card = (revision: string): Parameters<typeof materialCard>[0] => ({
    fact: {
      kind: "text",
      excerpt: null,
      files: [],
      minutes: 10,
      publishedAt: revision,
      seconds: null,
      position: 0,
      topic: null,
      image: null,
    },
    id,
    title: "Свет",
    route: `/lessons/${id}`,
    saved: false,
    course: null,
    courses: [],
    open: false,
    recent: null,
    club: false,
    live: true,
    fresh: false,
    received: [],
    repeat: null,
  });
  assert.equal(cardLabel(card(publishedAt)), "Запись эфира · 02:05");
  const { matchesDuration } = await import("../apps/web/library-tools.js");
  assert.equal(matchesDuration(id, card(publishedAt).fact, "short"), true);
  assert.equal(matchesDuration(id, card(publishedAt).fact, "long"), false);
  const render = (revision: string) => materialCard(card(revision));
  assert.doesNotMatch(render("2026-12-02T10:00:00.000Z"), /02:05/);
  assert.match(render(publishedAt), /Запись эфира · 02:05/);
});
