import { z } from "zod";

export const videoState = z.enum([
  "unknown",
  "uploading",
  "processing",
  "ready",
  "failed",
  "rejected",
]);
export type VideoState = z.infer<typeof videoState>;
export const webhookPath = "/integrations/kinescope/v1/webhook";
export const authorizationPath = "/integrations/kinescope/v1/authorize";
