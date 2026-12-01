import { test } from "node:test";
import assert from "node:assert/strict";
import {
  guideSections,
  visibleSections,
} from "../packages/contracts/club-guides.js";

const one = "00000000-0000-4000-8000-000000000001";
const two = "00000000-0000-4000-8000-000000000002";
await test("reader sees only eligible targets in the published section order", () => {
  const sections = guideSections.parse([
    {
      title: "Звук",
      steps: [
        { kind: "material", id: two },
        { kind: "material", id: one },
      ],
    },
    { title: "Закрытая тема", steps: [{ kind: "course", id: two }] },
  ]);
  assert.deepEqual(
    visibleSections(sections, [
      { kind: "material", id: one, title: "Запись", route: "/lessons/" + one },
    ]),
    [
      {
        title: "Звук",
        steps: [
          {
            kind: "material",
            id: one,
            title: "Запись",
            route: "/lessons/" + one,
            note: undefined,
          },
        ],
      },
    ],
  );
});
await test("the author's comment stays beside its step for the reader", () => {
  const sections = guideSections.parse([
    {
      title: "Звук",
      steps: [{ kind: "material", id: one, note: " Сначала " }],
    },
  ]);
  const [section] = visibleSections(sections, [
    { kind: "material", id: one, title: "Запись", route: "/lessons/" + one },
  ]);
  assert.equal(section?.steps[0]?.note, "Сначала");
});
