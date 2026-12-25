import assert from "node:assert/strict";
import { test } from "node:test";

await test("an imported replay is labelled as a recording instead of reading time", async () => {
  const id = "00000000-0000-4000-8000-000000000022";
  const undated = "00000000-0000-4000-8000-000000000023";
  const publishedAt = "2026-12-01T10:00:00.000Z";
  process.env.STAND_RECORDING_LINKS = JSON.stringify({
    [id]: {
      material: id,
      publishedAt,
      url: "https://example.org/lesson",
      digest: "0".repeat(64),
      chapters: [],
      seconds: 125,
    },
    // As production lists them: without a publication date.
    [undated]: {
      material: undated,
      url: "https://example.org/undated",
      digest: "0".repeat(64),
      chapters: [],
      seconds: 299,
    },
  });
  const { materialCard, cardBadge, cardDate, kindLabel } =
    await import("../apps/web/course-cards.js");
  const { materialKind, recordedLesson } =
    await import("../apps/web/linked-recording.js");
  const { matchesMaterialType } = await import("../apps/web/library-tools.js");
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
  // The badge shows the length alone and names the format only to a screen reader.
  const badge = (value: Parameters<typeof cardBadge>[0]) =>
    /<span class="sr">(.*), <\/span>(.*)<\/span>$/
      .exec(cardBadge(value))
      ?.slice(1);
  assert.deepEqual(badge(card(publishedAt)), ["Запись эфира", "2:05"]);
  assert.match(cardDate(card(publishedAt)), /^Эфир · \d+ \S+/);
  const render = (revision: string) => materialCard(card(revision));
  assert.doesNotMatch(render("2026-12-02T10:00:00.000Z"), /2:05/);
  assert.match(render(publishedAt), /art-badge.*2:05/);
  const lesson = { ...card(publishedAt), id: undated, live: false };
  assert.deepEqual(badge(lesson), ["Видео", "4:59"]);
  assert.equal(kindLabel(lesson), "Видео · 04:59");
  assert.equal(materialKind(undated, lesson.fact), "video");
  assert.ok(matchesMaterialType(undated, lesson.fact, "video"));
  assert.ok(!matchesMaterialType(undated, lesson.fact, "text"));
  assert.ok(recordedLesson(undated));
  assert.ok(!recordedLesson(id));
  const reading = { ...lesson, id: "00000000-0000-4000-8000-000000000024" };
  assert.deepEqual(badge(reading), ["Текст", "10 мин"]);
  assert.equal(materialKind(reading.id, reading.fact), "text");
});
