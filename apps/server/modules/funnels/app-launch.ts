import { createPublicKey, verify } from "node:crypto";
import { readSender } from "../../../../packages/contracts/telegram-profile.js";

// Telegram signs the launch of a mini app for third parties. The check needs the bot number and
// this public key, not the token: https://core.telegram.org/bots/webapps#validating-data-for-third-party-use
const telegramKey =
  "e7bf03a2fa4602af4580703d88dda5bb59f32ed8b02a56c187fe7d34caed242d";
// The stand has no Telegram. Its private half lies in the tests and signs only the controlled bot.
const controlledKey =
  "9340a827efc3e5c18aac2bec0f156e5a51977efb51e69b666042c85fd4462c15";
const lifetime = 24 * 3600;

function publicKey(hex: string) {
  return createPublicKey({
    key: Buffer.from("302a300506032b6570032100" + hex, "hex"),
    format: "der",
    type: "spki",
  });
}
export function readLaunch(
  bot: string,
  initData: string,
  now = Date.now(),
  key = bot === "controlled" ? controlledKey : telegramKey,
) {
  const fields = new URLSearchParams(initData);
  const signature = fields.get("signature");
  const issued = Number(fields.get("auth_date"));
  const age = now / 1000 - issued;
  if (!signature || !(age > -300 && age < lifetime)) return null;
  const signed = [...fields]
    .filter(([name]) => name !== "hash" && name !== "signature")
    .map(([name, value]) => name + "=" + value)
    .sort();
  const genuine = verify(
    null,
    Buffer.from([bot + ":WebAppData", ...signed].join("\n")),
    publicKey(key),
    Buffer.from(signature, "base64url"),
  );
  if (!genuine) return null;
  try {
    return readSender(JSON.parse(fields.get("user") ?? "null"));
  } catch {
    return null;
  }
}
