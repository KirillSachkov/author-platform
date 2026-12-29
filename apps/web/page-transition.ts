// The browser drops the transition between two pages when the tab is hidden, resized or
// already leaving. The page opens all the same, so the refusal is not an error to report.
for (const name of ["pageswap", "pagereveal"] as const)
  addEventListener(name, ({ viewTransition }) => {
    viewTransition?.ready.catch(() => undefined);
  });
// Compiled as a module, joined to the script that runs before the first paint.
export {};
