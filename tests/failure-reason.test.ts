import assert from "node:assert/strict";
import test from "node:test";
import { failureReason } from "../packages/runtime/failure-reason.js";

const address = "reader@example.test";
const code = "482913";
const failed = (message: string, fields: object, cause?: unknown) =>
  Object.assign(new Error(message, { cause }), fields);

await test("the log names the cause of a refused code without the address or the code", () => {
  const rejected = failureReason(
    failed(
      `Can't send mail\n    at ${address}.js:1:1\n550 <${address}>: unknown, code ${code}`,
      {
        code: "EENVELOPE",
        responseCode: 550,
        command: `RCPT TO:<${address}>`,
        response: `550 <${address}>`,
        rejected: [address],
      },
    ),
  );
  assert.match(
    rejected,
    /^Error code=EENVELOPE responseCode=550 command=RCPT TO at \S*failure-reason\.test\.[jt]s:\d+:\d+$/,
  );

  const broken = failureReason(
    failed(
      `Failed for ${address}`,
      {},
      failed('column "attempts" of relation "verification" does not exist', {
        code: "42703",
      }),
    ),
  );
  assert.match(broken, /caused by Error code=42703 column "attempts" of rel/);

  const duplicate = failureReason(
    failed(`duplicate key ${address}`, {
      code: "23505",
      schema: "identity",
      table: "user",
      constraint: "user_email_key",
      detail: `Key (email)=(${address}) already exists.`,
    }),
  );
  assert.match(
    duplicate,
    /code=23505 schema=identity table=user constraint=user_email_key/,
  );
  const refused = failureReason(
    new AggregateError([
      failed("", {
        code,
        command: `AUTH PLAIN ${address}`,
        column: address,
        syscall: "connect",
        errno: -61,
        $metadata: { httpStatusCode: 429, requestId: address },
      }),
    ]),
  );
  assert.match(
    refused,
    /^AggregateError at .*caused by Error command=AUTH PLAIN syscall=connect errno=-61 httpStatusCode=429 at /,
  );
  for (const line of [rejected, broken, duplicate, refused]) {
    assert.ok(!line.includes(address), line);
    assert.ok(!line.includes(code), line);
    assert.ok(!line.includes("\n"), line);
  }
  assert.equal(failureReason(address), "unknown");
});
