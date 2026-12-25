import { moment } from "./video-time.js";

const icon = (paths: string, solid = false) =>
  `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" ${solid ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'}>${paths}</svg>`;
const speaker = '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>';
const icons = {
  play: icon('<path d="M8 5.2v13.6L19 12z"/>', true),
  pause: icon('<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/>', true),
  sound: icon(
    speaker + '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  ),
  muted: icon(speaker + '<path d="m16 9.5 5 5M21 9.5l-5 5"/>'),
  window: icon(
    '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M12.5 12H18v4h-5.5z"/>',
  ),
  full: icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
};
const speeds = [1, 1.25, 1.5, 1.75, 2, 0.75];
const idleAfter = 2500;

// iPhone opens only the video itself, in the player of the system.
type AppleVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

// Browsers draw their own timeline and some fix its colour, so the site draws one.
// Without this script the native controls stay.
export function mountControls(video: AppleVideo) {
  const box = document.createElement("div");
  box.className = "rec";
  // A press on the picture gives the keys to the player.
  box.tabIndex = -1;
  video.before(box);
  const bar = document.createElement("div");
  bar.className = "rec-bar";
  box.append(video, bar);
  video.controls = false;

  function button(name: string, label: string, image: string, act: () => void) {
    const made = document.createElement("button");
    made.type = "button";
    made.className = "rec-" + name;
    made.innerHTML = image;
    made.title = label;
    made.setAttribute("aria-label", label);
    made.onclick = act;
    return made;
  }
  const relabel = (target: HTMLButtonElement, label: string, image: string) => {
    if (target.title === label) return;
    target.innerHTML = image;
    target.title = label;
    target.setAttribute("aria-label", label);
  };
  function range(name: string, label: string) {
    const made = document.createElement("input");
    made.type = "range";
    made.className = "rec-" + name;
    made.min = "0";
    made.setAttribute("aria-label", label);
    return made;
  }
  const toggle = () => {
    // A failed start is reported by the error event of the video.
    if (video.error) {
      // A new load forgets the place and the speed.
      const { currentTime, playbackRate } = video;
      video.load();
      video.currentTime = currentTime;
      video.playbackRate = playbackRate;
    }
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  };
  const fullscreen = () => {
    if (document.fullscreenElement === box)
      void document.exitFullscreen().catch(() => undefined);
    else if (document.fullscreenEnabled)
      void box.requestFullscreen().catch(() => undefined);
    else if (video.webkitEnterFullscreen) {
      // iPhone refuses until the length of the video is known.
      if (video.readyState) video.webkitEnterFullscreen();
      else if (video.paused || video.error) toggle();
    }
  };

  const seek = range("seek", "Перемотка");
  seek.step = "any";
  const play = button("play", "Смотреть", icons.play, toggle);
  const time = document.createElement("span");
  time.className = "rec-time";
  const mute = button("mute", "Выключить звук", icons.sound, () => {
    const silent = video.muted || !video.volume;
    if (silent && !video.volume) video.volume = loud;
    video.muted = !silent;
  });
  let loud = video.volume || 1;
  const volume = range("volume", "Громкость");
  volume.max = "1";
  volume.step = "0.05";
  const speed = button("speed", "Скорость", "", () => {
    video.playbackRate =
      speeds[(speeds.indexOf(video.playbackRate) + 1) % speeds.length] ?? 1;
  });
  const row = document.createElement("div");
  row.append(play, mute, volume, time, speed);
  if (document.pictureInPictureEnabled)
    row.append(
      button("window", "Картинка в картинке", icons.window, () => {
        if (document.pictureInPictureElement === video)
          void document.exitPictureInPicture().catch(() => undefined);
        else void video.requestPictureInPicture().catch(() => undefined);
      }),
    );
  const full = button("full", "На весь экран", icons.full, fullscreen);
  row.append(full);
  bar.append(seek, row);

  const length = () => (Number.isFinite(video.duration) ? video.duration : 0);
  const fill = (input: HTMLInputElement, part: number) => {
    input.style.setProperty("--done", `${String(part * 100)}%`);
  };
  function showTime() {
    const total = length();
    const at = video.currentTime;
    seek.disabled = !total;
    seek.max = String(total || 1);
    seek.value = String(total ? at : 0);
    fill(seek, total ? at / total : 0);
    const text = moment(at) + (total ? " / " + moment(total) : "");
    if (time.textContent !== text) {
      time.textContent = text;
      seek.setAttribute("aria-valuetext", text.replace("/", "из"));
    }
  }
  function showState() {
    const still = video.paused || !!video.error;
    box.classList.toggle("paused", still);
    if (still) relabel(play, "Смотреть", icons.play);
    else relabel(play, "Пауза", icons.pause);
  }
  function showSound() {
    const silent = video.muted || video.volume === 0;
    volume.value = String(silent ? 0 : video.volume);
    fill(volume, silent ? 0 : video.volume);
    if (silent) relabel(mute, "Включить звук", icons.muted);
    else relabel(mute, "Выключить звук", icons.sound);
  }
  function showSpeed() {
    speed.textContent = String(video.playbackRate).replace(".", ",") + "×";
    speed.setAttribute("aria-label", "Скорость " + speed.textContent);
  }
  seek.oninput = () => {
    video.currentTime = Number(seek.value);
    showTime();
  };
  // The level before the slider moves is the one to return to.
  for (const type of ["pointerdown", "focus"])
    volume.addEventListener(type, () => {
      if (video.volume) loud = video.volume;
    });
  volume.oninput = () => {
    video.volume = Number(volume.value);
    video.muted = false;
  };

  // The bar leaves a playing video and returns with a movement, a touch or a key.
  let idle = 0;
  let held = false;
  const wake = () => {
    box.classList.remove("idle");
    clearTimeout(idle);
    idle = window.setTimeout(() => {
      if (!held) box.classList.add("idle");
    }, idleAfter);
  };
  // The first touch only brings the bar back. Until the finger is up the bar takes
  // no presses, or the same touch would land on a button nobody saw.
  let waking = false;
  const release = (event: Event) => {
    held = false;
    if (event.type === "pointercancel") waking = false;
    if (!waking) wake();
    // A long press or two fingers end without a click.
    else
      window.setTimeout(() => {
        if (!waking) return;
        waking = false;
        wake();
      }, 400);
  };
  box.addEventListener("pointerdown", (event) => {
    held = true;
    // The finger or the mouse may leave the player before it is up.
    for (const type of ["pointerup", "pointercancel"])
      window.addEventListener(type, release, { once: true });
    waking =
      event.pointerType === "touch" &&
      !box.classList.contains("paused") &&
      box.classList.contains("idle");
  });
  box.addEventListener(
    "click",
    (event) => {
      if (!waking) return;
      waking = false;
      event.stopPropagation();
      event.preventDefault();
      wake();
    },
    { capture: true },
  );
  for (const type of ["pointermove", "pointerdown", "focusin", "keydown"])
    box.addEventListener(type, () => {
      if (!waking) wake();
    });
  video.onclick = () => {
    box.focus({ preventScroll: true });
    toggle();
  };
  video.ondblclick = fullscreen;
  box.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowLeft: -5, ArrowRight: 5 }[event.key];
    if (step && event.target !== volume) {
      const end = length();
      if (end)
        video.currentTime = Math.min(
          end,
          Math.max(0, video.currentTime + step),
        );
    } else if (
      event.key === " " &&
      (event.target === seek || event.target === box)
    )
      toggle();
    else return;
    event.preventDefault();
  };

  const on = (types: string[], act: () => void) => {
    for (const type of types) video.addEventListener(type, act);
    act();
  };
  on(
    ["timeupdate", "seeking", "seeked", "durationchange", "emptied"],
    showTime,
  );
  on(["play", "pause", "ended", "error", "loadstart"], showState);
  for (const type of ["waiting", "playing", "canplay", "pause", "error"])
    video.addEventListener(type, () =>
      box.classList.toggle("waiting", type === "waiting"),
    );
  on(["volumechange"], showSound);
  on(["ratechange"], showSpeed);
  video.addEventListener("play", wake);
  box.addEventListener("fullscreenchange", () => {
    const open = document.fullscreenElement === box;
    relabel(full, open ? "Свернуть" : "На весь экран", icons.full);
    if (open) box.focus();
  });
}
