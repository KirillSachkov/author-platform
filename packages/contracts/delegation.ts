import { z } from "zod";

export const installationId = z.string().regex(/^(?:ap|lp)-[0-9a-f]{16}$/);
export const authorContext = z.strictObject({
  accountId: z.string().min(1),
  installation: z.union([installationId, z.uuid()]),
  connected: z.boolean(),
});
export const connectEnvironment = z.strictObject({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
});
export const contextPath = "/api/v1/delegation/context";
export const connectPath = "/api/v1/delegation/connect";
export const revokePath = "/api/v1/delegation/revoke";
