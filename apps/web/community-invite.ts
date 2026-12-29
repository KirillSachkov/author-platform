export const invitationFailed =
  "Не удалось получить приглашение. Попробуй ещё раз.";
/** A fresh personal invitation. Null: the chat no longer needs one. */
export async function requestInvitation(
  scope: string,
  target: string,
  signal?: AbortSignal,
) {
  const response = await fetch(`/api/v1/community/${scope}/${target}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error("Invitation refused");
  const { url } = (await response.json()) as { url?: unknown };
  return typeof url === "string" && /^https:\/\/t\.me\/\+[\w-]+$/.test(url)
    ? url
    : null;
}
