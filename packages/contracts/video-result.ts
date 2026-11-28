// This contract also runs as a native browser module.
export const videoStates = [
  "unknown",
  "uploading",
  "processing",
  "ready",
  "failed",
  "rejected",
] as const;
function member<T extends string>(
  values: readonly T[],
  value: unknown,
): value is T {
  return values.some((item) => item === value);
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function invalid(): never {
  throw new TypeError("Некорректный ответ видеооперации.");
}
export function providerAddress(raw: unknown, role: "upload" | "embed") {
  if (typeof raw !== "string") return invalid();
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !(role === "upload"
      ? /^[a-z0-9-]*uploader[a-z0-9-]*\.kinescope\.io$/.test(url.hostname)
      : url.hostname === "kinescope.io" ||
        url.hostname.endsWith(".kinescope.io"))
  )
    return invalid();
  return url.href;
}
function uuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
function parseAttempt(value: unknown) {
  if (!record(value)) return invalid();
  const {
    id,
    label,
    externalId,
    state,
    transferIssue,
    endpoint,
    embed,
    filename,
    bytes,
  } = value;
  if (
    !uuid(id) ||
    typeof label !== "string" ||
    label !== "ap-upload-" + id ||
    (externalId !== null && !uuid(externalId)) ||
    !member(videoStates, state) ||
    (transferIssue !== null && transferIssue !== "expired") ||
    typeof filename !== "string" ||
    !filename.length ||
    filename.length > 255 ||
    typeof bytes !== "number" ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    (endpoint !== null &&
      (state !== "uploading" || transferIssue === "expired"))
  )
    return invalid();
  const attempt = {
    id,
    label,
    externalId,
    state,
    transferIssue,
    endpoint: endpoint === null ? null : providerAddress(endpoint, "upload"),
    embed: embed === null ? null : providerAddress(embed, "embed"),
    filename,
    bytes,
  };
  if (Object.keys(value).length !== Object.keys(attempt).length)
    return invalid();
  return attempt;
}
const errors: Record<number, readonly string[]> = {
  400: ["invalid_command"],
  401: ["sign_in_required"],
  403: ["author_required"],
  404: ["video_block_missing"],
  409: ["different_file"],
  415: ["json_required"],
  503: ["provider_configuration", "unavailable"],
};
export function parseVideoResponse(status: number, value: unknown) {
  if (!record(value)) return invalid();
  if (status !== 200) {
    const error = value.error;
    if (!member(errors[status] ?? [], error) || Object.keys(value).length !== 1)
      return invalid();
    return { error };
  }
  if (Object.keys(value).some((key) => key !== "attempt" && key !== "warning"))
    return invalid();
  const attempt = value.attempt === null ? null : parseAttempt(value.attempt);
  if (!("warning" in value)) return { attempt };
  const warning = value.warning;
  if (
    !member(["lookup_unavailable", "recording_mismatch"] as const, warning) ||
    !attempt ||
    (warning === "recording_mismatch" && (attempt.endpoint || attempt.embed))
  )
    return invalid();
  return { attempt, warning };
}
