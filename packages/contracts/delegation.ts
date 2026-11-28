import { z } from "zod";

export const authorContext = z.strictObject({
  accountId: z.string().min(1),
  connected: z.boolean(),
});
export const connectEnvironment = z.strictObject({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
export const contextPath = "/api/v1/delegation/context";
export const connectPath = "/api/v1/delegation/connect";
export const revokePath = "/api/v1/delegation/revoke";
