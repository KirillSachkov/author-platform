import { readFileSync } from "node:fs";
import { createTransport } from "nodemailer";
import { z } from "zod";

const smtpSettings = z.strictObject({
  host: z.hostname(),
  port: z.number().int().min(1).max(65535),
  security: z.enum(["tls", "starttls"]),
  user: z.string().min(1),
  password: z.string().min(1),
  from: z.email(),
});

function createMailer() {
  const path = process.env.SMTP_CONFIG_FILE;
  const settings = path
    ? smtpSettings.parse(JSON.parse(readFileSync(path, "utf8")) as unknown)
    : undefined;
  const transport = createTransport({
    ...(settings
      ? {
          host: settings.host,
          port: settings.port,
          secure: settings.security === "tls",
          requireTLS: true,
          tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
          auth: { user: settings.user, pass: settings.password },
        }
      : {
          host: process.env.SMTP_HOST ?? "mailpit",
          port: Number(process.env.SMTP_PORT ?? 1025),
        }),
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return { transport, from: settings?.from ?? "platform@example.test" };
}
const mail = createMailer();
export const codeLifetimeMinutes = 5;
export async function deliverCode({
  email,
  otp,
}: {
  email: string;
  otp: string;
}) {
  await mail.transport.sendMail({
    from: { name: "Авторская платформа", address: mail.from },
    to: email,
    subject: "Код входа в кабинет",
    text: `Код входа: ${otp}. Срок действия — ${codeLifetimeMinutes} мин.`,
  });
}

export function sendContactMail(email: string, subject: string, text: string) {
  return mail.transport.sendMail({ from: mail.from, to: email, subject, text });
}
