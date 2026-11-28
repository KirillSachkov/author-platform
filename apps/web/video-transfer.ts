const chunkSize = 4 * 1024 * 1024;

// SHA-256 of the concatenated binary SHA-256 digests of successive 4 MiB chunks.
export async function fingerprint(file: Blob, signal: AbortSignal) {
  const parts = new Uint8Array(32 * Math.ceil(file.size / chunkSize));
  for (let start = 0; start < file.size; start += chunkSize) {
    signal.throwIfAborted();
    const bytes = await file.slice(start, start + chunkSize).arrayBuffer();
    parts.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      32 * (start / chunkSize),
    );
  }
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", parts)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
function offset(reply: Response, max: number) {
  const value = reply.headers.get("Upload-Offset");
  if (
    !reply.ok ||
    value === null ||
    !/^\d+$/.test(value) ||
    Number(value) > max
  )
    throw new Error(
      "Проверь состояние попытки и срок действия адреса передачи.",
    );
  return Number(value);
}
export async function transfer(
  file: Blob,
  url: string,
  signal: AbortSignal,
  progress: (bytes: number) => void,
  request: typeof fetch = fetch,
) {
  const options = {
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    signal,
  } as const;
  const headers = { "Tus-Resumable": "1.0.0" };
  let current = offset(
    await request(url, { ...options, method: "HEAD", headers }),
    file.size,
  );
  progress(current);
  while (current < file.size) {
    const end = Math.min(current + chunkSize, file.size);
    const reply = await request(url, {
      ...options,
      method: "PATCH",
      headers: {
        ...headers,
        "Upload-Offset": String(current),
        "Content-Type": "application/offset+octet-stream",
      },
      body: file.slice(current, end),
    });
    if (reply.status !== 204 || offset(reply, file.size) !== end)
      throw new Error("Передача прервана. Продолжи с тем же файлом.");
    current = end;
    progress(current);
  }
}
