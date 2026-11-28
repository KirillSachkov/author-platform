import { z } from "zod";

export const standSample = z.strictObject({
  version: z.literal(1),
  revision: z.string().regex(/^[0-9a-f]{40}$/),
  sample: z.string().min(1),
});

export async function fetchSample() {
  const response = await fetch(new URL("/api/v1/stand", process.env.API_URL), {
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error("API unavailable");
  const body: unknown = await response.json();
  return standSample.parse(body);
}
