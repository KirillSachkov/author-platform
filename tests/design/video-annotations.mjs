// The isolated provider frame plays a generated WebM. All authoring, access,
// publication and resume requests go to the built stand.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: Object.fromEntries(
    ["app", "tools", "fixture", "out"].map((key) => [key, { type: "string" }]),
  ),
});
const { chromium } = createRequire(join(values.tools, "package.json"))(
  "playwright",
);
const {
  cookies,
  ids: { edit },
} = JSON.parse(await readFile(values.fixture, "utf8"));
const source = await readFile(
  new URL("../fixtures/chapters.webm", import.meta.url),
);
const browser = await chromium.launch();
await mkdir(values.out, { recursive: true });
try {
  const author = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    recordVideo: { dir: values.out },
  });
  await author.addCookies(
    cookies.author.split("; ").map((pair) => {
      const i = pair.indexOf("=");
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        url: values.app,
      };
    }),
  );
  const page = await author.newPage();
  const url = values.app + "/author/materials/" + edit.lesson;
  await page.goto(url);
  const section = page.locator("[data-video]").first();
  await section.getByRole("button", { name: "Главы", exact: true }).click();
  await section
    .locator("[data-local-source]")
    .setInputFiles({
      name: "synthetic.webm",
      mimeType: "video/webm",
      buffer: source,
    });
  await section.locator("[data-current-chapter]").waitFor();
  await section.locator("video").evaluate(
    (v) =>
      new Promise((resolve) => {
        v.onseeked = resolve;
        v.currentTime = 2;
      }),
  );
  await section.locator("[data-current-chapter]").click();
  assert.equal(await section.getByLabel("Начало главы").inputValue(), "0:02");
  await section.getByLabel("Название главы").fill("Второй пример");
  await page.screenshot({ path: join(values.out, "author.png") });
  async function save() {
    await Promise.all([
      page.waitForNavigation(),
      section.getByRole("button", { name: "Сохранить черновик" }).click(),
    ]);
  }
  await save();
  await section.getByRole("button", { name: "Субтитры", exact: true }).click();
  const upload = section.locator("[data-track-file]");
  async function track(text) {
    await upload.setInputFiles({
      name: "пример.vtt",
      mimeType: "text/vtt",
      buffer: Buffer.from(text),
    });
  }
  await track("не дорожка");
  await section.getByText(/Проверь язык и файл/).waitFor();
  const caption = "WEBVTT\n\n00:00.000 --> 00:04.500\nНаблюдаем движение";
  await track(caption);
  await section.getByText("Дорожка готова к сохранению.").waitFor();
  await save();
  async function command(path, body) {
    const reply = await author.request.post(values.app + "/api/v1/" + path, {
      data: body,
      headers: { Origin: values.app },
    });
    assert.equal(reply.status(), 200, await reply.text());
    return reply.json();
  }
  const publication = (
    await command("materials", { action: "read", materialId: edit.lesson })
  ).publication;
  await command("courses", {
    action: "publishLessons",
    lessons: [
      {
        materialId: edit.lesson,
        version: publication.version,
        visibility: { open: true, expectedGeneration: publication.generation },
      },
    ],
  });
  await author.close();
  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      recordVideo: { dir: values.out },
    });
    const reader = await context.newPage();
    await reader.route(
      "https://player.kinescope.io/latest/iframe.player.js",
      (r) =>
        r.fulfill({
          contentType: "application/javascript",
          body: `
      window.Kinescope={IframePlayer:{async create(target,options){
        const frame=document.createElement("iframe");target.replaceChildren(frame);
        frame.src=options.url;
        await new Promise(resolve=>frame.onload=resolve);
        const item=options.playlist[0];
        frame.contentWindow.postMessage({tracks:item.vtt},"*");
        return {Events:{},on(){},seekTo(seconds){frame.contentWindow.postMessage({seconds},"*")},
          enableTextTrack(lang){frame.contentWindow.postMessage({lang},"*")},
          disableTextTrack(){frame.contentWindow.postMessage({lang:""},"*")}};
      }}};`,
        }),
    );
    await reader.route("https://kinescope.io/embed/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: `<video controls playsinline style="width:100%" src="/synthetic.webm"></video><script>
      const video=document.querySelector("video");onmessage=e=>{
        if(e.source!==parent)return;
        if(e.data.tracks) for(const t of e.data.tracks){
          const track=document.createElement("track");track.kind="subtitles";track.srclang=t.srcLang;track.src=t.src;video.append(track);
        }
        if("seconds" in e.data)video.currentTime=e.data.seconds;
        if("lang" in e.data)for(const track of video.textTracks)track.mode=track.language===e.data.lang?"showing":"disabled";
      }</script>`,
      }),
    );
    await reader.route("https://kinescope.io/synthetic.webm", (r) =>
      r.fulfill({ contentType: "video/webm", body: source }),
    );
    await reader.goto(values.app + "/lessons/" + edit.lesson);
    await reader.getByRole("button", { name: "0:02 · Второй пример" }).click();
    const media = reader
      .frames()
      .find((f) => f.url().startsWith("https://kinescope.io/embed/"));
    await media.waitForFunction(
      () => document.querySelector("video").currentTime === 2,
    );
    const select = reader.getByLabel("Субтитры");
    await select.selectOption("ru");
    await media.waitForFunction(
      () =>
        document.querySelector("video").textTracks[0].activeCues?.[0]?.text ===
        "Наблюдаем движение",
    );
    await reader.screenshot({
      path: join(values.out, "learner-" + width + ".png"),
    });
    await select.selectOption("");
    await media.waitForFunction(
      () => document.querySelector("video").textTracks[0].mode === "disabled",
    );
    await context.close();
  }
  await writeFile(
    join(values.out, "result.json"),
    JSON.stringify({
      provider: "controlled",
      localSourceSeconds: 2,
      rejectedInvalidTrack: true,
      visibleCue: true,
      switchedOff: true,
      viewports: [390, 1280],
    }),
  );
} finally {
  await browser.close();
}
