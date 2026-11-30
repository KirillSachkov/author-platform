type Theme = "system" | "light" | "dark";
function applyTheme(theme: string | null): Theme {
  const choice = theme === "light" || theme === "dark" ? theme : "system";
  document.documentElement.dataset.theme = choice;
  return choice;
}

let theme: Theme = "system";
try {
  theme = applyTheme(localStorage.getItem("cabinet-theme"));
} catch {
  applyTheme(theme);
}
document.addEventListener("DOMContentLoaded", () => {
  const select = document.querySelector<HTMLSelectElement>("#cabinet-theme");
  if (!select) return;
  select.value = theme;
  select.addEventListener("change", () => {
    const value = applyTheme(select.value);
    try {
      localStorage.setItem("cabinet-theme", value);
    } catch {
      // Browser storage may be disabled.
    }
  });
});
