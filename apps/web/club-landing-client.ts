// PROTOTYPE, throw away. Motion and the simulated way in for the club landing.
const all = <T extends Element = HTMLElement>(
  query: string,
  root: ParentNode = document,
) => [...root.querySelectorAll<T>(query)];
const one = <T extends Element = HTMLElement>(
  query: string,
  root: ParentNode = document,
) => root.querySelector<T>(query);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const rub = (n: number) =>
  Math.round(n).toLocaleString("ru-RU").replace(/\s/g, "\u00a0");
document.documentElement.classList.add("js");

// Hero: lesson cards fly out of the club card once and keep circling it.
const hero = one("[data-hero]");
const scene = one("[data-scene]");
const pass = one("#pass");
if (hero && scene && pass) {
  const cards = all(".orb", scene).filter((card) => card.offsetWidth);
  const layers = cards.map(() => -1);
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let width = 0;
  let height = 0;
  let visible = true;
  let spin = 0;
  let last = 0;
  let born = 0;
  new ResizeObserver(() => {
    width = scene.clientWidth;
    height = scene.clientHeight;
    if (calm) requestAnimationFrame(draw);
  }).observe(scene);
  const draw = (now: number) => {
    born ||= now;
    spin += (Math.min(now - (last || now), 50) / 1000) * 0.14;
    last = now;
    pointer.x += (pointer.tx - pointer.x) * 0.08;
    pointer.y += (pointer.ty - pointer.y) * 0.08;
    const radius = Math.min(width * 0.46, 330);
    const lift = Math.min(height * 0.38, 245);
    cards.forEach((card, i) => {
      const own = i / cards.length;
      const t = calm ? 1 : clamp((now - born - 250 - own * 450) / 1000);
      const out = 1 - (1 - t) ** 4;
      const a = spin + own * Math.PI * 2 - (1 - out) * 1.8;
      const depth = (Math.cos(a) + 1) / 2;
      const x = Math.sin(a) * radius * out + pointer.x * 14 * depth;
      const y = Math.cos(a) * lift * out + pointer.y * 10 * depth;
      const size = (0.66 + 0.4 * depth) * (0.3 + 0.7 * out);
      card.style.transform = `translate(-50%,-50%) translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${(Math.sin(a) * 5).toFixed(2)}deg) scale(${size.toFixed(3)})`;
      // Repaint only when a card really moves to another depth.
      const layer = Math.round(depth * 24);
      if (layer !== layers[i]) {
        layers[i] = layer;
        card.style.setProperty("--far", ((1 - layer / 24) * 0.62).toFixed(2));
        card.style.zIndex = String(layer + (layer < 12 ? 0 : 20));
      }
      card.style.visibility = t ? "visible" : "hidden";
    });
    pass.style.transform = `translate(-50%,-50%) perspective(1100px) rotateX(${(-pointer.y * 9).toFixed(2)}deg) rotateY(${(pointer.x * 13).toFixed(2)}deg)`;
    pass.style.setProperty("--shine", `${(50 + pointer.x * 40).toFixed(1)}%`);
    if (visible && !calm) requestAnimationFrame(draw);
  };
  new IntersectionObserver(([entry]) => {
    const was = visible;
    visible = Boolean(entry?.isIntersecting);
    if (visible && !was && !calm) requestAnimationFrame(draw);
  }).observe(hero);
  requestAnimationFrame(draw);
  if (matchMedia("(hover: hover)").matches && !calm)
    hero.addEventListener("pointermove", (event) => {
      pointer.tx = (event.clientX / innerWidth) * 2 - 1;
      pointer.ty = (event.clientY / innerHeight) * 2 - 1;
    });
}

// Small scenes play once, when they are seen.
const seen = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        entry.target.classList.add("in");
        seen.unobserve(entry.target);
      }
  },
  { threshold: 0.45 },
);
for (const place of all("[data-in]")) seen.observe(place);

// The club feed: the oldest card comes back on top, the lanes take turns.
const stream = one("[data-stream]");
if (stream && !calm) {
  const spring =
    "linear(0,.09 6%,.55 20%,.86 31%,1.02 43%,1.045 51%,1.015 67%,.998 82%,1)";
  const lanes = all(".lane", stream);
  let turn = 0;
  let timer = 0;
  const next = () => {
    const open = lanes.filter((lane) => lane.offsetWidth);
    const lane = open[turn++ % open.length];
    const card = lane?.lastElementChild;
    if (!lane || !(card instanceof HTMLElement) || document.hidden) return;
    lane.prepend(card);
    const gap = parseFloat(getComputedStyle(lane).rowGap) || 0;
    const shift = card.offsetHeight + gap;
    lane.animate(
      [{ transform: `translateY(${-shift}px)` }, { transform: "none" }],
      { duration: 900, easing: spring },
    );
    card.animate(
      [
        { opacity: 0, transform: "scale(.72) rotate(-5deg)" },
        { opacity: 1, offset: 0.35 },
        { transform: "none" },
      ],
      { duration: 900, easing: spring },
    );
    card.classList.add("new");
    setTimeout(() => card.classList.remove("new"), 1500);
  };
  const run = (on: boolean) => {
    clearInterval(timer);
    if (on) timer = window.setInterval(next, 1700);
  };
  let near = false;
  new IntersectionObserver(([entry]) => {
    near = Boolean(entry?.isIntersecting);
    run(near);
  }).observe(stream);
  // A pointer over the feed holds it, so that a card can be read.
  stream.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") run(false);
  });
  stream.addEventListener("pointerleave", () => {
    run(near);
  });
}

// The floating way in stays out of the hero, the price and the ending.
const dock = one("[data-dock]");
if (dock) {
  const busy = new Set<Element>();
  const watch = new IntersectionObserver((entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) busy.add(entry.target);
      else busy.delete(entry.target);
    dock.classList.toggle("on", !busy.size);
    dock.inert = busy.size > 0;
  });
  for (const place of all(".hero, .price, .end")) watch.observe(place);
}

const change = (update: () => void) => {
  if (calm || !("startViewTransition" in document)) update();
  else document.startViewTransition(update);
};

// Price: every place on the page follows the chosen term.
let shown = 3000;
let counting = 0;
function price(total: number) {
  const from = shown;
  const began = performance.now();
  cancelAnimationFrame(counting);
  const tick = (now: number) => {
    const t = calm ? 1 : clamp((now - began) / 520);
    shown = from + (total - from) * (1 - (1 - t) ** 4);
    for (const place of all("[data-total]:not(input),[data-lunch-sum]"))
      place.textContent = rub(shown);
    for (const place of all("[data-lunch]"))
      place.textContent = "× " + Math.round(shown / 600);
    if (t < 1) counting = requestAnimationFrame(tick);
  };
  counting = requestAnimationFrame(tick);
}
document.addEventListener("change", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (input.matches("[data-agree]")) {
    one(".check")?.classList.remove("miss");
    return;
  }
  if (!input.dataset.total) return;
  const months = Number(input.value);
  const total = Number(input.dataset.total);
  for (const same of all<HTMLInputElement>(`.terms input[value="${months}"]`))
    same.checked = true;
  price(total);
  const each = rub(total / months);
  for (const place of all("[data-per]"))
    place.textContent =
      months === 1
        ? "Разовая оплата или продление каждый месяц"
        : `Выходит ${each} ₽ в месяц`;
  for (const place of all("[data-term]"))
    place.textContent = input.dataset.label ?? "";
  for (const place of all("[data-lunch-term]"))
    place.textContent =
      months === 1 ? "на месяц" : months === 6 ? "на полгода" : "на год";
  for (const place of all("[data-dock-price]"))
    place.textContent = `${each} ₽ в месяц`;
});

const dialog = (id: string) => document.getElementById(id) as HTMLDialogElement;
function step(name: string) {
  change(() => {
    for (const part of all("[data-step]", dialog("join")))
      part.hidden = part.dataset.step !== name;
    dialog("join").dataset.at = name;
  });
  if (name === "done" && !calm) cheer();
}
function cheer() {
  const box = document.createElement("div");
  box.className = "cheer";
  box.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 36; i++) {
    const bit = document.createElement("i");
    bit.style.cssText = `--x:${(Math.random() * 2 - 1).toFixed(2)};--y:${(-0.4 - Math.random()).toFixed(2)};--r:${Math.round(Math.random() * 720)}deg;--c:${["#ff7a2f", "#bd420e", "#ffc48f", "#1d1e1b", "#fff"][i % 5]};--d:${Math.round(Math.random() * 120)}ms`;
    box.append(bit);
  }
  dialog("join").append(box);
  setTimeout(() => box.remove(), 2200);
}

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target instanceof HTMLDialogElement) {
    target.close();
    return;
  }
  const button = target.closest<HTMLElement>("button");
  if (!button) return;
  if (button.dataset.open) dialog(button.dataset.open).showModal();
  else if (button.hasAttribute("data-close")) button.closest("dialog")?.close();
  else if (button.hasAttribute("data-join")) {
    button.closest("dialog")?.close();
    step("term");
    dialog("join").showModal();
  } else if (button.dataset.to) {
    const agree = one<HTMLInputElement>("[data-agree]");
    if (button.hasAttribute("data-pay") && !agree?.checked) {
      agree?.closest(".check")?.classList.add("miss");
      agree?.focus();
      return;
    }
    if (button.dataset.way) dialog("join").dataset.way = button.dataset.way;
    step(button.dataset.to);
  } else if (button.dataset.goal) goal(button);
});

function goal(tab: HTMLElement) {
  for (const other of all("[data-goal]")) {
    const on = other === tab;
    other.setAttribute("aria-selected", String(on));
    other.tabIndex = on ? 0 : -1;
    dialogless("g-" + other.dataset.goal).hidden = !on;
  }
}
const dialogless = (id: string) => document.getElementById(id) as HTMLElement;
one(".goals")?.addEventListener("keydown", (event) => {
  const tabs = all("[data-goal]");
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[
    event.key
  ];
  if (at < 0 || !move) return;
  event.preventDefault();
  const next = tabs[(at + move + tabs.length) % tabs.length]!;
  next.focus();
  goal(next);
});
