import assert from "node:assert/strict";
import { test } from "node:test";

await test("an imported replay is labelled as a recording instead of reading time", async () => {
  const id = "00000000-0000-4000-8000-000000000022";
  process.env.STAND_SERVER_PREVIEW = "1";
  process.env.STAND_RECORDING_LINKS = JSON.stringify({
    [id]: {
      material: id,
      url: "https://example.org/lesson",
      digest: "0".repeat(64),
      chapters: [],
      seconds: 125,
    },
  });
  const { materialCard } = await import("../apps/web/course-cards.js");
  const html = materialCard({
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
  assert.match(html, /Запись эфира · 02:05/);
});
