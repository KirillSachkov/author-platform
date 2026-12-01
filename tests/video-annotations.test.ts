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
  for (const block of ["STYLE\n::cue {color:lime}", "REGION\nid:main"])
    assert.ok(
      materialCommand.safeParse({
        ...command,
        tracks: [
          {
            language: "ru",
            vtt: command.tracks[0]!.vtt.replace("WEBVTT", "WEBVTT\n\n" + block),
          },
        ],
      }).success,
    );
  for (const length of [2, 3, 4, 5]) {
    const vtt = [
      "WEBVTT",
      "NOTE Пример",
      "первая реплика\n00:00.000 --> 00:01.000\nДвижение",
    ].join("\n".repeat(length));
    assert.ok(
      materialCommand.safeParse({
        ...command,
        tracks: [{ language: "ru", vtt }],
      }).success,
    );
  }
  for (const changes of [
    { chapters: [{ position: 0, title: "Название\0" }] },
    { chapters: [{ position: 0, title: "Название\udc01" }] },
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

await test("MCP reads the recording revision and confirms a saved annotation draft", async () => {
  const { parseCommandReply } =
    await import("../packages/contracts/command-reply.js");
  const materialId = crypto.randomUUID(),
    blockId = crypto.randomUUID(),
    recordingId = crypto.randomUUID();
  const view = {
    recordingId,
    version: 1,
    duration: null,
    fingerprint: "a".repeat(64),
    chapters: [],
    tracks: [],
  };
  const command = { materialId, blockId, action: "video_annotations" } as const;
  assert.deepEqual(
    parseCommandReply("material", command, { status: 200, view }).view,
    view,
  );
  const save = {
    materialId,
    blockId,
    recordingId,
    version: 1,
    chapters: [],
    tracks: [],
    action: "video_annotations_save",
  } as const;
  assert.deepEqual(
    parseCommandReply(
      "material",
      { ...save, chapters: [], tracks: [] },
      { status: 200, view: { materialVersion: 4 } },
    ).view,
    { materialVersion: 4 },
  );
  assert.equal(
    materialCommand.safeParse({
      ...save,
      tracks: [
        { language: "ru", vtt: "\nWEBVTT\n\n00:00.000 --> 00:01.000\nПример" },
      ],
    }).success,
    false,
  );
});
