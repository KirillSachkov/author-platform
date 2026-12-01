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
// The strip at the edge of the window that scrolls the page reaches past the bars
// and leaves most of a low window alone. The page goes this far per frame.
const edge = () => Math.min(128, window.innerHeight * 0.18);
const pace = 12;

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
  function scroll() {
    const step =
      at.y < edge() ? -pace : at.y > window.innerHeight - edge() ? pace : 0;
    if (step) {
      window.scrollBy(0, step);
      carrying.over(under(), at.y);
    }
    frame = requestAnimationFrame(scroll);
  }
  function finish(drop: boolean) {
    if (!held) return;
    cancelAnimationFrame(frame);
    const landed = lifted;
    held = null;
    lifted = false;
    if (!landed) return;
    if (drop) carrying.drop(under(), at.y);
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
  });
  window.addEventListener("pointermove", (event) => {
    if (event.pointerId !== held?.pointer) return;
    at = { x: event.clientX, y: event.clientY };
    if (!lifted) {
      if (Math.hypot(at.x - held.x, at.y - held.y) < slop) return;
      if (!carrying.lift(held.handle)) {
        held = null;
        return;
      }
      lifted = true;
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
  // A long press on the handle starts neither native dragging nor the system menu.
  for (const type of ["dragstart", "contextmenu"])
    root.addEventListener(
      type,
      (event) => {
        if (!held) return;
        event.preventDefault();
        event.stopPropagation();
      },
      { capture: true },
    );
}
