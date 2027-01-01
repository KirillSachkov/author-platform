// Called by tests/video-annotations-stand.py. The isolated provider frame plays a generated WebM. All authoring, access,
// publication and resume requests go to the built stand.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: Object.fromEntries(
    ["app", "fixture", "out"].map((key) => [key, { type: "string" }]),
  ),
});
const { chromium } = createRequire(
  join(process.env.BROWSER_TOOLS, "package.json"),
)("playwright");
const { author: authorCookie, lesson } = JSON.parse(
  await readFile(values.fixture, "utf8"),
);
const source = await readFile(
  new URL("fixtures/chapters.webm", import.meta.url),
);
async function provider(reader) {
  reader.setDefaultTimeout(20000);
  await reader.route(
    "https://player.kinescope.io/v2.206.0/iframe.player.js",
    (r) =>
      r.fulfill({
        contentType: "application/javascript",
        body: `
      window.Kinescope={IframePlayer:{async create(target,options){
        const frame=document.createElement("iframe");target.replaceChildren(frame);
        frame.src=options.url;
        await new Promise(resolve=>frame.onload=resolve);
        return {Events:{},on(){},async destroy(){frame.remove()},
          async play(){throw new DOMException("User gesture required", "NotAllowedError")},
          async setPlaylistItemOptions(item){
            if(item.vtt)frame.contentWindow.postMessage({tracks:item.vtt},"*");
          },
          getCurrentTime(){
            const port=new MessageChannel();frame.contentWindow.postMessage({read:true},"*",[port.port2]);
            return new Promise(resolve=>port.port1.onmessage=e=>{port.port1.close();resolve(e.data)});
          },async seekTo(seconds){frame.contentWindow.postMessage({seconds},"*")}};
      }}};`,
      }),
  );
  await reader.route("https://kinescope.io/embed/**", (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<video controls playsinline style="width:100%" src="data:video/webm;base64,${source.toString("base64")}"></video><script>
      const video=document.querySelector("video");
      const play=document.createElement("button");
      play.textContent="Запустить запись";
      play.onclick=()=>video.play();
      document.body.prepend(play);
      onmessage=e=>{
        if(e.source!==parent)return; if(e.data.read)e.ports[0].postMessage(video.currentTime);
        if(e.data.tracks){
          const menu=document.createElement("select");
          menu.setAttribute("aria-label","Субтитры");
          menu.add(new Option("Выкл.",""));
          for(const t of e.data.tracks){
            const track=document.createElement("track");
            track.kind="subtitles";track.srclang=t.srcLang;track.src=t.src;video.append(track);
            menu.add(new Option(t.label,t.srcLang));
          }
          menu.onchange=()=>{
            for(const track of video.textTracks)track.mode=track.language===menu.value?"showing":"disabled";
          };
          play.after(menu);
        }
        if("seconds" in e.data)video.currentTime=e.data.seconds;
      }</script>`,
    }),
  );
}
const browser = await chromium.launch();
await mkdir(values.out, { recursive: true });
try {
  const author = await browser.newContext({
    viewport: { width: 1024, height: 768 },
    recordVideo: { dir: values.out },
  });
  await author.addCookies(
    authorCookie.split("; ").map((pair) => {
      const i = pair.indexOf("=");
      return {
        name: pair.slice(0, i),
        value: pair.slice(i + 1),
        url: values.app,
      };
    }),
  );
  const page = await author.newPage();
  page.setDefaultTimeout(20000);
  const url = values.app + "/author/materials/" + lesson;
  await page.goto(url);
  const videos = page.locator("[data-video]");
  assert.equal(await videos.count(), 2);
  const section = videos.first();
  await section.getByRole("button", { name: "Главы", exact: true }).click();
  await section.locator("[data-chapter-fields]").waitFor();
  await section.locator("[data-local-source]").setInputFiles({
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
  assert.equal(await section.getByLabel("Начало главы").inputValue(), "00:02");
  await section.getByLabel("Название главы").fill("Второй пример");
  await page.screenshot({ path: join(values.out, "author.png") });
  async function save(block = section) {
    await block.getByRole("button", { name: "Сохранить черновик" }).click();
    await block.locator("[data-annotations]").waitFor({ state: "hidden" });
  }
  await save();
  await section.getByRole("button", { name: "Субтитры", exact: true }).click();
  await section.locator("[data-track-fields]").waitFor();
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
  const second = videos.nth(1);
  await second.getByRole("button", { name: "Главы", exact: true }).click();
  await second.locator("[data-chapter-fields]").waitFor();
  assert.equal(await second.getByLabel("Начало главы").count(), 0);
  await second.getByRole("button", { name: "Добавить главу" }).click();
  await second.getByLabel("Начало главы").fill("0:01");
  await second.getByLabel("Название главы").fill("Отдельное наблюдение");
  await section.getByRole("button", { name: "Главы", exact: true }).click();
  await section.locator("[data-chapter-fields]").waitFor();
  await section.getByLabel("Название главы").fill("Второй пример после правки");
  await save(second);
  assert.equal(
    await section.getByLabel("Название главы").inputValue(),
    "Второй пример после правки",
  );
  await page.locator("[data-save-draft]").click();
  await section.locator("[data-annotations]").waitFor({ state: "hidden" });
  async function command(path, body) {
    const reply = await author.request.post(values.app + "/api/v1/" + path, {
      data: body,
      headers: { Origin: values.app },
    });
    assert.equal(reply.status(), 200, await reply.text());
    return reply.json();
  }
  const publication = (
    await command("materials", { action: "read", materialId: lesson })
  ).publication;
  await command("courses", {
    action: "publishLessons",
    lessons: [
      {
        materialId: lesson,
        version: publication.version,
        visibility: { open: true, expectedGeneration: publication.generation },
      },
    ],
  });
  await provider(page);
  await section.getByRole("button", { name: "Главы", exact: true }).click();
  await section
    .getByRole("button", { name: "Открыть опубликованную запись" })
    .click();
  const published = section.locator("[data-published-frame] iframe");
  await published.waitFor();
  const player = await (await published.elementHandle()).contentFrame();
  await player.waitForFunction(
    () => document.querySelector("video")?.readyState >= 1,
  );
  await player.evaluate(
    () =>
      new Promise((resolve) => {
        const video = document.querySelector("video");
        video.onseeked = resolve;
        video.currentTime = 3;
      }),
  );
  await player.waitForFunction(
    () => document.querySelector("video").currentTime === 3,
  );
  await section.locator("[data-current-chapter]").click();
  assert.equal(
    await section.getByLabel("Начало главы").nth(1).inputValue(),
    "00:03",
  );
  await author.close();
  for (const width of [390, 1280]) {
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      recordVideo: { dir: values.out },
    });
    const reader = await context.newPage();
    await provider(reader);
    await reader.goto(values.app + "/lessons/" + lesson);
    await reader
      .getByRole("button", { name: /0:02\s*Второй пример после правки/ })
      .click();
    // The chosen part is marked without playing.
    await reader
      .locator('.timecodes [aria-current="time"]', {
        hasText: "Второй пример после правки",
      })
      .waitFor();
    await reader
      .getByRole("button", { name: /0:01\s*Отдельное наблюдение/ })
      .waitFor();
    const frameElement = await reader
      .locator("[data-recording-player]")
      .first()
      .locator("iframe")
      .elementHandle();
    const media = await frameElement.contentFrame();
    await media.waitForFunction(
      () => document.querySelector("video").currentTime === 2,
    );
    assert.equal(
      await reader.getByRole("button", { name: /субтитры/i }).count(),
      0,
    );
    const subtitles = media.getByRole("combobox", { name: "Субтитры" });
    await subtitles.selectOption({ label: "ru" });
    await media.waitForFunction(
      () =>
        document.querySelector("video").textTracks[0]?.mode === "showing" &&
        document.querySelector("video").textTracks[0]?.activeCues?.[0]?.text ===
          "Наблюдаем движение",
    );
    await reader.screenshot({
      path: join(values.out, "learner-" + width + ".png"),
    });
    await subtitles.selectOption("");
    await media.waitForFunction(
      () => document.querySelector("video").textTracks[0].mode === "disabled",
    );
    const second = reader.locator("[data-recording-player]").nth(1);
    await second.getByRole("button", { name: "Воспроизвести" }).click();
    const recording = second.frameLocator("iframe");
    await recording.getByRole("button", { name: "Запустить запись" }).click();
    const manual = await (
      await second.locator("iframe").elementHandle()
    ).contentFrame();
    await manual.waitForFunction(
      () => document.querySelector("video").currentTime > 0.4,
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
      manualPlayback: true,
      viewports: [390, 1280],
    }),
  );
} finally {
  await browser.close();
}
