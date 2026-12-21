// The proposed desktop layout is applied only to the pinned reference.
// compare.mjs also saves the original pair before adding this layout.
export async function centeredWorkspace(page, screen) {
  const origin = new URL(page.url()).origin;
  if (
    ![
      process.env.DESIGN_ACCEPTED_WEB,
      process.env.DESIGN_CATALOGUE_WEB,
    ].includes(origin)
  )
    throw Error("A supplemental layout belongs only on the reference");
  await page.evaluate((profile) => {
    if (profile) {
      if (innerWidth < 960) return;
      const column = document.getElementById("signed-in");
      const frame = column.closest(".page");
      frame.style.marginInline = "auto";
      frame.style.paddingInline = "24px";
      column.style.maxWidth = "720px";
      column.style.marginInline = "auto";
    } else {
      for (const panel of document.querySelectorAll("main .pg"))
        panel.style.marginInline = "auto";
    }
  }, screen.startsWith("profile-"));
}
