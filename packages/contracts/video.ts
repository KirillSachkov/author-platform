import { z } from "zod";

import { videoStates } from "./video-result.js";
export const videoState = z.enum(videoStates);
export type VideoState = z.infer<typeof videoState>;
export const webhookPath = "/integrations/kinescope/v1/webhook";
export const authorizationPath = "/integrations/kinescope/v1/authorize";
