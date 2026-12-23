// A page shows its buttons before the scripts behind them have arrived. A press in between
// did nothing, and a form could leave the page. Keep the last one and repeat it: module
// scripts run before DOMContentLoaded, so by then somebody answers.
let pressed: HTMLElement | undefined;
function keep(event: MouseEvent) {
  const button = (event.target as Element | null)?.closest<HTMLElement>(
    "button",
  );
  // A popover opens without any script.
  if (!button || button.hasAttribute("popovertarget")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  pressed = button;
}
document.addEventListener("click", keep, true);
document.addEventListener("DOMContentLoaded", () => {
  document.removeEventListener("click", keep, true);
  if (pressed?.isConnected) pressed.click();
});
// Compiled as a module, joined to the script that runs before the first paint.
export {};
