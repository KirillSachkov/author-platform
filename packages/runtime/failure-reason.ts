// The message of an error can carry an address, a code or a row: a mail server repeats the
// recipient, PostgreSQL the value. The log takes only the parts a library names itself, each
// in the form that part has: the class, the codes, the names of the schema and the line.
const name = /^[a-z_]\w{0,62}$/i;
const parts: Record<string, RegExp> = {
  // SQLSTATE has five characters, a sign-in code six digits.
  code: /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{2,40})$/,
  responseCode: /^[2-5]\d\d$/,
  // The argument that follows the command is an address or a password.
  command:
    /^(?:CONN|EHLO|HELO|STARTTLS|AUTH(?: (?:PLAIN|LOGIN|CRAM-MD5|XOAUTH2))?|MAIL FROM|RCPT TO|DATA|QUIT)(?![^\s:])/,
  syscall: /^[a-z]{1,20}$/,
  // The mail library puts its own code over the one of the socket. The number stays.
  errno: /^-\d{1,5}$/,
  // The answer of a cloud service.
  httpStatusCode: /^[1-5]\d\d$/,
  schema: name,
  table: name,
  column: name,
  constraint: name,
};
// A missing column, table or permission. Its message names the schema and never a value.
const schemaErrors = new Set(["42703", "42P01", "42501"]);
const frame =
  /^\s+at .*?([\w@.+-]+(?:\/[\w@.+-]+){0,3}\.[cm]?[jt]s:\d+:\d+)\)?$/m;

function describe(error: Error) {
  const fields = error as Error & Record<string, unknown>;
  const answer = fields.$metadata as Record<string, unknown> | undefined;
  const known = Object.entries(parts).flatMap(([part, form]) => {
    const value = fields[part] ?? answer?.[part];
    const text =
      typeof value === "string" || typeof value === "number"
        ? form.exec(String(value))?.[0]
        : undefined;
    return text ? [`${part}=${text}`] : [];
  });
  if (schemaErrors.has(String(fields.code)))
    known.push(error.message.split("\n")[0]!);
  // The first lines of a stack repeat the message, however many it has.
  const stack =
    (error.message ? error.stack?.split(error.message).pop() : error.stack) ??
    "";
  const place = frame.exec(stack)?.[1];
  return [
    name.test(error.name) ? error.name : "Error",
    ...known,
    ...(place ? [`at ${place}`] : []),
  ].join(" ");
}
/** Why something failed, for the log: without personal data. */
export function failureReason(error: unknown) {
  const reasons: string[] = [];
  const seen = new Set<unknown>();
  let current = error;
  while (current instanceof Error && !seen.has(current) && seen.size < 4) {
    seen.add(current);
    reasons.push(describe(current));
    current =
      current.cause ??
      (current instanceof AggregateError ? current.errors[0] : undefined);
  }
  return reasons.join(", caused by ") || "unknown";
}
