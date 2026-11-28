import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins/email-otp";
import { createTransport } from "nodemailer";
import { z } from "zod";
import { database } from "./database.js";

const mail = createTransport({
  host: process.env.SMTP_HOST ?? "mailpit",
  port: Number(process.env.SMTP_PORT ?? 1025),
  connectionTimeout: 3000,
  socketTimeout: 5000,
});
export async function deliverCode({
  email,
  otp,
}: {
  email: string;
  otp: string;
}) {
  await mail.sendMail({
    from: "Авторская платформа <platform@example.test>",
    to: email,
    subject: "Код входа в кабинет",
    text: `Код входа: ${otp}. Он действует 5 минут.`,
  });
}
function configureAuth() {
  const secret = z.string().min(32).parse(process.env.BETTER_AUTH_SECRET);
  return betterAuth({
    database,
    secret,
    telemetry: { enabled: false },
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost",
    session: { cookieCache: { enabled: false } },
    plugins: [
      emailOTP({
        storeOTP: "hashed",
        expiresIn: 300,
        allowedAttempts: 3,
        sendVerificationOTP: deliverCode,
      }),
    ],
  });
}
let instance: ReturnType<typeof configureAuth> | undefined;
export function auth() {
  return (instance ??= configureAuth());
}
