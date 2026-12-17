import { z } from "zod";
import { permission } from "./author-permissions.js";
import { connectEnvironment, installationId } from "./delegation.js";

export const profilesPath = "/api/v1/delegation/profiles";
export const endpointPath = "/api/v1/delegation/endpoint";
export const invokePath = "/api/v1/delegation/invoke";
export const localInvokePath = "/api/v1/delegation/local";
export const invocationBytes = 14 * 1024 * 1024 + 4096;
export const environment = z.enum(["test", "live"]);
export const installation = z.strictObject({
  environment,
  installation: z.uuid().toLowerCase(),
});
export type Installation = z.infer<typeof installation>;
export const remoteOrigin = z.url({ protocol: /^https$/ }).refine((value) => {
  const parsed = new URL(value);
  return (
    value === parsed.origin &&
    !parsed.username &&
    !parsed.password &&
    parsed.origin !== "null"
  );
});
export const grants = z
  .array(permission)
  .min(1)
  .max(permission.options.length)
  .refine((a) => a.length === new Set(a).size);
const assignedInstallation = installation.extend({
  accountId: z.string().min(1),
});
export const profileChange = z.discriminatedUnion("action", [
  assignedInstallation.extend({
    action: z.literal("register"),
    ...connectEnvironment.shape,
    grants,
  }),
  assignedInstallation.extend({
    action: z.literal("revoke"),
    connectionId: z.uuid(),
  }),
]);
export const logEntry = z.strictObject({
  environment: z.enum(["local", "test", "live"]),
  date: z.iso.datetime(),
  connectionId: z.uuid(),
  tool: z.string().regex(/^[a-z_]+$/),
  action: z.string().regex(/^[a-zA-Z_.]+$/),
  status: z.int().min(100).max(599),
});
export const operationLog = z.array(logEntry);
export const profileDetail = z.strictObject({
  connectionId: z.uuid(),
  grants,
  created: z.iso.datetime(),
});
export const profilesView = z.strictObject({
  accountId: z.string().min(1),
  endpoint: installation.nullable(),
  profiles: z.array(profileDetail),
  localConnected: z.boolean(),
  history: operationLog,
});
export const currentConnection = z.strictObject({
  installation: z.union([installationId, installation.shape.installation]),
  environment: z.union([environment, z.literal("local")]),
  connectionId: z.uuid(),
  grants,
});
export const permissionLabels: Record<z.infer<typeof permission>, string> = {
  read: "Читать материалы, программы, набор и предложения",
  draft: "Редактировать черновики и загружать файлы",
  media: "Управлять видео, записями и дорожками",
  publish: "Публиковать программы, материалы и события",
  trial: "Отправлять пробу владельцу или в закрытый канал",
  send: "Подтверждать и останавливать отправки",
  sales: "Изменять тарифы, цены и порядок набора",
  payments: "Читать платежи, с поддержкой проводить возвраты",
  support: "Открывать карточки учеников и заказы",
  rights: "Изменять доступ и восстанавливать кабинеты",
  analytics: "Читать события, отчёты и историю контактов",
  settings: "Менять настройки и просматривать операции клиентов",
  checks: "Проверять состояние установки и записывать технические результаты",
};
