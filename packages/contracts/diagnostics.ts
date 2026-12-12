import { z } from "zod";

export const diagnosticsPath = "/api/v1/diagnostics";
export const services = {
  site: "Сайт",
  bot: "Авторский бот",
  payments: "Платежи",
  access: "Выдача прав",
  mail: "Почта",
  video: "Видео",
  backup: "Резервирование",
  disk: "Свободное место",
  critical: "Критические ошибки",
};
const revision = z.string().regex(/^[0-9a-f]{40}$/);
const instant = z.iso.datetime({ offset: true });
export const report = z.strictObject({
  revision,
  checkedAt: instant,
  botMode: z.enum(["controlled", "external"]).nullable(),
  recordedAt: instant.nullable(),
  restoredAt: instant.nullable(),
  restoredRecord: instant.nullable(),
  lossSeconds: z.int().nonnegative().nullable(),
  dailyCopies: z.int().min(0).max(30),
  checks: z.record(
    z.enum(Object.keys(services) as (keyof typeof services)[]),
    z.boolean().nullable(),
  ),
  telegram: z.enum(["confirmed", "pending", "idle"]),
});
export const diagnostics = z.strictObject({
  revision,
  state: z.enum(["current", "missing", "stale"]),
  report: report.nullable(),
});
