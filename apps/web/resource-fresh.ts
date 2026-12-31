export async function fresh(selector: string) {
  const response = await fetch(location.href, {
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw new Error();
  const next = new DOMParser().parseFromString(
    await response.text(),
    "text/html",
  );
  const field = document.querySelector<HTMLElement>(selector);
  if (
    !field?.isConnected ||
    field.textContent !== next.querySelector(selector)?.textContent
  )
    throw new Error();
  return field;
}
