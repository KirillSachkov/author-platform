// A finger or a pen carries a row by its handle. A mouse uses native dragging
// and the keyboard its own keys; all of them share the rules of the page.
export interface Carrying {
  // Takes the row of the handle, or refuses.
  lift: (handle: HTMLElement) => boolean;
  // Shows where the row would land under the finger.
  over: (target: Element | null, y: number) => void;
  drop: (target: Element | null, y: number) => void;
  // The row is no longer held, whatever happened to it.
  release: () => void;
}
// A tap trembles less than this, in CSS pixels.
const slop = 6;
// A click this soon after a carry belongs to it, in milliseconds.
const tapDelay = 350;
// The strip at the edge of the window that scrolls the page reaches past the bars
// and leaves most of a low window alone. The page goes this far per millisecond.
const edge = () => Math.min(128, window.innerHeight * 0.18);
const pace = 0.7;

export function carryByTouch(
  root: Element,
  handles: string,
  carrying: Carrying,
) {
  let held: {
    handle: HTMLElement;
    pointer: number;
    x: number;
    y: number;
  } | null = null;
  let lifted = false;
  let at = { x: 0, y: 0 };
  let frame = 0;
  const under = () => document.elementFromPoint(at.x, at.y);
  let last = 0;
  let carriedAt = -Infinity;
  function scroll(now: number) {
    const passed = last ? Math.min(now - last, 50) : 0;
    last = now;
    // A row lifted near an edge waits until the finger goes towards it.
    const start = held?.y ?? at.y;
    const way =
      at.y < edge() && at.y < start - slop
        ? -1
        : at.y > window.innerHeight - edge() && at.y > start + slop
          ? 1
          : 0;
    if (way) {
      window.scrollBy(0, way * pace * passed);
      carrying.over(under(), at.y);
    }
    frame = requestAnimationFrame(scroll);
  }
  // A long press on the handle must not start native dragging of its rows.
  let rows: HTMLElement[] = [];
  function finish(drop: boolean) {
    if (!held) return;
    cancelAnimationFrame(frame);
    const landed = lifted;
    held = null;
    lifted = false;
    for (const row of rows) row.draggable = true;
    rows = [];
    if (!landed) return;
    if (drop) {
      carrying.drop(under(), at.y);
      carriedAt = performance.now();
    }
    carrying.release();
  }
  root.addEventListener("pointerdown", (event) => {
    if (
      !(event instanceof PointerEvent) ||
      event.pointerType === "mouse" ||
      !event.isPrimary ||
      !(event.target instanceof Element)
    )
      return;
    const handle = event.target.closest<HTMLElement>(handles);
    if (!handle) return;
    finish(false);
    at = { x: event.clientX, y: event.clientY };
    held = { handle, pointer: event.pointerId, ...at };
    for (
      let row = handle.closest<HTMLElement>('[draggable="true"]');
      row && root.contains(row);
      row = row.closest<HTMLElement>('[draggable="true"]')
    ) {
      row.draggable = false;
      rows.push(row);
    }
  });
  window.addEventListener("pointermove", (event) => {
    if (event.pointerId !== held?.pointer) return;
    at = { x: event.clientX, y: event.clientY };
    if (!lifted) {
      if (Math.hypot(at.x - held.x, at.y - held.y) < slop) return;
      if (!carrying.lift(held.handle)) {
        finish(false);
        return;
      }
      lifted = true;
      last = 0;
      frame = requestAnimationFrame(scroll);
    }
    carrying.over(under(), at.y);
  });
  window.addEventListener("pointerup", (event) => {
    if (event.pointerId === held?.pointer) finish(true);
  });
  window.addEventListener("pointercancel", (event) => {
    if (event.pointerId === held?.pointer) finish(false);
  });
  // A browser may still take a short carry for a tap on the handle.
  root.addEventListener(
    "click",
    (event) => {
      if (
        performance.now() - carriedAt > tapDelay ||
        !(event.target instanceof Element) ||
        !event.target.closest(handles)
      )
        return;
      carriedAt = -Infinity;
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
  // A new touch, press or key is no longer that carry.
  for (const type of ["pointerdown", "keydown"])
    root.addEventListener(
      type,
      () => {
        carriedAt = -Infinity;
      },
      { capture: true },
    );
  // A long press does not open the system menu.
  root.addEventListener("contextmenu", (event) => {
    if (held) event.preventDefault();
  });
}
