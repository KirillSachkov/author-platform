// A page shows its buttons before the scripts behind them have arrived. A press in between
// did nothing, and a form could leave the page. Keep the last one and repeat it: module
// scripts run before DOMContentLoaded, so by then somebody answers. After a longer wait
// the person no longer expects it, and a payment must not start by surprise.
const expected = 5000;
let pressed: HTMLElement | undefined;
let pressedAt = 0;
function keep(event: MouseEvent) {
  const button = (event.target as Element | null)?.closest<HTMLElement>(
    "button",
  );
  // A popover opens without any script.
  if (!button || button.hasAttribute("popovertarget")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  pressed = button;
  pressedAt = performance.now();
}
document.addEventListener("click", keep, true);
document.addEventListener("DOMContentLoaded", () => {
  document.removeEventListener("click", keep, true);
  if (pressed?.isConnected && performance.now() - pressedAt < expected)
    pressed.click();
});
// Compiled as a module, joined to the script that runs before the first paint.
export {};
