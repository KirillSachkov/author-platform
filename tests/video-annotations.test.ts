import assert from "node:assert/strict";
import test from "node:test";
import { materialCommand } from "../packages/contracts/materials.js";

await test("author edits timecodes and a language track on one recording revision", () => {
  const command = {
    action: "video_annotations_save",
    materialId: crypto.randomUUID(),
    blockId: crypto.randomUUID(),
    recordingId: crypto.randomUUID(),
    version: 1,
    chapters: [{ position: 0, title: "Начало" }],
    tracks: [
      { language: "ru", vtt: "WEBVTT\n\n00:00.000 --> 00:01.000\nПример" },
    ],
  };
  assert.ok(materialCommand.safeParse(command).success);
  for (const changes of [
    { chapters: [{ position: -1, title: "Начало" }] },
    { chapters: [...command.chapters, ...command.chapters] },
    { tracks: [...command.tracks, ...command.tracks] },
    {
      tracks: [
        { language: "ru", vtt: "WEBVTT\n\n00:02.000 --> 00:01.000\nПример" },
      ],
    },
  ])
    assert.equal(
      materialCommand.safeParse({ ...command, ...changes }).success,
      false,
    );
});
