// The message of an error can carry an address, a code or a row: a mail server repeats the
// recipient, PostgreSQL the value. The log takes only the parts a library names itself:
// the class, the codes, the names of the schema and the line of the program.
const word = /^[\w .-]{1,60}$/;
const parts = [
  "code",
  "responseCode",
  "command",
  "syscall",
  "schema",
  "table",
  "column",
  "constraint",
] as const;
// A missing column, table or permission. Its message names the schema and never a value.
const schemaErrors = new Set(["42703", "42P01", "42501"]);
const frame =
  /^\s+at .*?([\w@.+-]+(?:\/[\w@.+-]+){0,3}\.[cm]?[jt]s:\d+:\d+)\)?$/m;

function describe(error: Error) {
  const fields = error as Error & Record<string, unknown>;
  const known = parts.flatMap((name) => {
    const value = fields[name];
    // The command of a mail server is followed by its argument, the address.
    const text =
      typeof value === "number"
        ? String(value)
        : typeof value === "string"
          ? value.split(":")[0]!
          : "";
    return word.test(text) ? [`${name}=${text}`] : [];
  });
  if (schemaErrors.has(String(fields.code)))
    known.push(error.message.split("\n")[0]!);
  // The first lines of a stack repeat the message, however many it has.
  const stack = error.stack?.split(error.message).pop() ?? "";
  const place = frame.exec(stack)?.[1];
  return [
    word.test(error.name) ? error.name : "Error",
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
    current = current.cause;
  }
  return reasons.join(", caused by ") || "unknown";
}
