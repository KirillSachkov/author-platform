import { z } from "zod";
import { channelId } from "./communications.js";

const channels = z.strictObject({
  preview: channelId.optional(),
  publish: channelId.optional(),
});
export function messageChannel(
  kind: "preview" | "publish",
  configuration: unknown,
  communities: readonly string[],
) {
  const parsed = channels.safeParse(configuration);
  if (!parsed.success) return;
  const value = parsed.data[kind];
  if (
    !value ||
    parsed.data.preview === parsed.data.publish ||
    communities.includes(value)
  )
    return;
  return value;
}
const telegramChannel = z.object({
  type: z.literal("channel"),
  id: z.int().negative(),
  username: z.string().optional(),
  active_usernames: z.array(z.string()).optional(),
});
export function matchesChannel(
  mode: "preview" | "publish",
  address: string,
  reply: unknown,
) {
  const result = telegramChannel.safeParse(reply);
  if (!result.success || String(result.data.id) !== address) return false;
  return (
    mode === "publish" ||
    (!result.data.username && !result.data.active_usernames?.length)
  );
}
