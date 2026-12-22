export const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// A phone shows the first time codes, the rest open with one press.
const shown = 6;
export function foldCodes(codes: HTMLElement) {
  const all = codes.childElementCount;
  if (all <= shown + 1) return;
  const more = document.createElement("button");
  more.type = "button";
  more.className = "codes-all";
  more.textContent = `Все таймкоды · ${all}`;
  more.addEventListener("click", () => {
    codes.classList.remove("folded");
    more.remove();
  });
  codes.classList.add("folded");
  codes.append(more);
}
