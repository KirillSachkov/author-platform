// Runs before the first paint, so a page never flashes in the other theme.
type Theme = "system" | "light" | "dark";
const root = document.documentElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
// The cabinet is light until its reader chooses otherwise.
function stored(): Theme {
  try {
    const value = localStorage.getItem("cabinet-theme");
    return value === "dark" || value === "system" ? value : "light";
  } catch {
    return "light";
  }
}
function applyTheme(theme: Theme) {
  root.dataset.theme = theme;
  root.dataset.scheme =
    theme === "system" ? (systemDark.matches ? "dark" : "light") : theme;
}
applyTheme(stored());
systemDark.addEventListener("change", () => applyTheme(stored()));
document.addEventListener("cabinet-theme", (event) => {
  const theme = (event as CustomEvent<Theme>).detail;
  try {
    localStorage.setItem("cabinet-theme", theme);
  } catch {
    // Browser storage may be disabled.
  }
  applyTheme(theme);
});
// The direction of the previous step decides how this page enters.
try {
  const direction = sessionStorage.getItem("cabinet-direction");
  sessionStorage.removeItem("cabinet-direction");
  const [step] = performance.getEntriesByType("navigation");
  if (
    step instanceof PerformanceNavigationTiming &&
    step.type === "back_forward"
  )
    root.dataset.enter = "bwd";
  else if (direction === "fwd" || direction === "bwd")
    root.dataset.enter = direction;
} catch {
  // Browser storage may be disabled.
}
