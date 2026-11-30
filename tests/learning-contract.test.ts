import assert from "node:assert/strict";
import test from "node:test";
import {
  libraryReply,
  playbackReply,
  visitReply,
} from "../packages/contracts/learning.js";

await test("learning accepts only lesson routes and UUIDs for the visit and recording", () => {
  const id = crypto.randomUUID();
  const course = crypto.randomUUID();
  const view = {
    courses: [
      {
        id: course,
        title: "Курс",
        continueRoute: "/courses/" + course + "/lessons/" + id + "#video-" + id,
      },
    ],
    materials: [],
    purchases: null,
  };
  assert.ok(libraryReply.safeParse(view).success);
  for (const route of [
    "https://example.test",
    "//example.test",
    "/author/materials/" + id,
    "/lessons/not-a-uuid",
    "/lessons/" + id + "?next=/account",
  ]) {
    assert.equal(
      libraryReply.safeParse({
        ...view,
        courses: [{ ...view.courses[0], continueRoute: route }],
      }).success,
      false,
    );
  }
  assert.equal(visitReply.safeParse({ visitId: "wrong" }).success, false);
  assert.equal(
    playbackReply.safeParse({
      recording: "wrong",
      embed: "https://kinescope.io/embed/lesson",
    }).success,
    false,
  );
});

await test("an author can publish an optional placement alongside existing required lessons", async () => {
  const { outline } = await import("../packages/contracts/programmes.js");
  const materialId = crypto.randomUUID();
  const entries = [
    { id: crypto.randomUUID(), materialId },
    {
      id: crypto.randomUUID(),
      title: "Практика",
      lessons: [{ id: crypto.randomUUID(), materialId, optional: true }],
    },
  ];
  assert.deepEqual(outline.parse(entries), entries);
});
