import { personalPath } from "./personal-urls.js";
import { z } from "zod";

const label = (max: number) =>
  z
    .string()
    .regex(/\S/)
    .max(max)
    .regex(/^[^<>\p{Cc}\p{Cs}]+$/u);
const node = label(26);
// Links are for explicit navigation only. Never fetch, embed or resolve them.
export const publicLink = z
  .string()
  .max(2048)
  .refine((value) => {
    if (!/^https:\/\/[a-z\d.-]+(?:\/[a-z\d._~/-]*)?$/i.test(value))
      return false;
    const url = URL.parse(value);
    if (
      !url ||
      url.hostname.length > 253 ||
      personalPath(url.pathname) ||
      /\.svgz?(?:\/|$)/i.test(value) ||
      /\/\.{1,2}(?:\/|$)/.test(value)
    )
      return false;
    const { hostname } = url;
    return (
      /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/.test(hostname) &&
      !/(^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|private|corp|test|invalid|example|onion|arpa|nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me)$/.test(
        hostname,
      )
    );
  });
export const resourceOverview = z.strictObject({
  summary: label(420),
  diagram: z.strictObject({
    kind: z.enum(["flow", "hub", "layers"]),
    nodes: z.tuple([node, node, node]),
    caption: label(160),
  }),
  repository: publicLink.optional(),
  website: publicLink.optional(),
});
