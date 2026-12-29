import { writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { createTransport } from "nodemailer";
import { z } from "zod";
import { letterHtml, letterText, type Letter } from "../letter.js";
import { postboxRecipient, receives } from "./postbox.js";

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
function createPostbox() {
  if (process.env.PLATFORM_POSTBOX !== "1") return;
  const settings = z
    .object({
      POSTBOX_FROM: z.email(),
      POSTBOX_RECIPIENT: postboxRecipient,
      POSTBOX_ACCESS_KEY_ID: z.string().min(1),
      POSTBOX_SECRET_ACCESS_KEY: z.string().min(1),
    })
    .parse(process.env);
  const client = new SESv2Client({
    endpoint: "https://postbox.cloud.yandex.net",
    region: "ru-central1",
    maxAttempts: 1,
    credentials: {
      accessKeyId: settings.POSTBOX_ACCESS_KEY_ID,
      secretAccessKey: settings.POSTBOX_SECRET_ACCESS_KEY,
    },
  });
  return { client, settings };
}
const postbox = createPostbox();
const mail = createMailer();
export const codeLifetimeMinutes = 5;
export const codeNote = `Код действует ${codeLifetimeMinutes} минут. Никому его не сообщай.`;
export function cabinetLink(path: string) {
  const origin =
    process.env.RECOVERY_PUBLIC_ORIGIN ||
    process.env.BETTER_AUTH_URL ||
    process.env.COMMERCE_ORIGIN;
  return origin ? new URL(path, origin).href : path;
}
export async function deliverCode({
  email,
  otp,
}: {
  email: string;
  otp: string;
}) {
  await sendMail({ name: "Авторская платформа", address: mail.from }, email, {
    subject: "Код входа в кабинет",
    parts: [
      { code: otp },
      "Введи его на странице, где запрашивал вход.",
      { note: codeNote + " Если запрашивал не ты, ничего не делай." },
    ],
  });
}

export async function sendContactMail(email: string, letter: Letter) {
  return sendMail(mail.from, email, letter);
}
async function sendMail(
  from: string | { name: string; address: string },
  email: string,
  letter: Letter,
) {
  const { subject } = letter;
  const text = letterText(letter);
  if (process.env.SCENARIO_CHILD && process.env.SCENARIO_INBOX) {
    const file = join(process.env.SCENARIO_INBOX, randomUUID());
    await writeFile(file, JSON.stringify({ email, subject, text }), {
      mode: 0o600,
    });
    await rename(file, file + ".json");
    return;
  }
  const html = letterHtml(letter);
  if (postbox && !email.toLowerCase().endsWith(".test")) {
    if (!receives(postbox.settings.POSTBOX_RECIPIENT, email)) {
      throw new Error("Адресат отсутствует в почтовом профиле стенда");
    }
    await postbox.client.send(
      new SendEmailCommand({
        FromEmailAddress: postbox.settings.POSTBOX_FROM,
        Destination: { ToAddresses: [email] },
        Content: {
          Simple: {
            Subject: { Data: subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: text, Charset: "UTF-8" },
              Html: { Data: html, Charset: "UTF-8" },
            },
          },
        },
      }),
    );
    return;
  }
  await mail.transport.sendMail({ from, to: email, subject, text, html });
}
