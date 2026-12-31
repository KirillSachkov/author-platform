import { z } from "zod";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  memberChallenge,
  memberCredential,
  memberPath,
  memberStart,
  libraryCommandBytes,
} from "../../packages/contracts/club-library.js";

const fail = (): never => {
  throw new Error("Подключение недоступно.");
};
export function connection(origin: string) {
  if (
    !/^https:\/\/[a-z0-9.-]+(:\d+)?$|^http:\/\/127\.0\.0\.1(:\d+)?$/.test(
      origin,
    ) ||
    new URL(origin).origin !== origin ||
    !process.getuid
  )
    fail();
  const directory = join(homedir(), ".club-library-mcp");
  const path = join(
    directory,
    createHash("sha256").update(origin).digest("hex") + ".json",
  );
  const saved = memberCredential.extend({ origin: z.literal(origin) });
  function checkDirectory() {
    const dir = lstatSync(directory);
    if (!dir.isDirectory() || dir.uid !== process.getuid!() || dir.mode & 0o077)
      fail();
  }
  function load() {
    checkDirectory();
    const fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const file = fstatSync(fd);
      if (
        !file.isFile() ||
        file.nlink !== 1 ||
        file.uid !== process.getuid!() ||
        file.mode & 0o077 ||
        file.size > 2048
      )
        fail();
      return saved.parse(JSON.parse(readFileSync(fd, "utf8")));
    } finally {
      closeSync(fd);
    }
  }

  async function post(route: string, body: unknown, token?: string) {
    const response = await fetch(origin + memberPath + route, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (route === "/revoke" && response.status === 401) return null;
    if (!response.ok || !response.body) return fail();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    const limit = route === "/read" ? libraryCommandBytes : 4096;
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        await reader.cancel();
        fail();
      }
      chunks.push(part.value);
    }
    const value: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
    if (route === "/token" && response.status === 202) return null;
    if (response.status !== 200) fail();
    return value;
  }

  async function connect(id: string) {
    const request = memberStart.parse({ id });
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkDirectory();
    if (existsSync(path)) {
      if (Date.parse(load().expiresAt) > Date.now())
        throw new Error("Сначала отключи прежнее подключение.");
      unlinkSync(path);
    }
    const challenge = memberChallenge.parse(await post("/device", request));
    const deadline = Math.min(
      Date.parse(challenge.expiresAt),
      Date.now() + 300000,
    );
    console.log(origin + "/club-library/mcp");
    console.log(
      "Запрос № " + id.slice(-8) + " · код для кабинета – " + challenge.code,
    );
    console.log(
      "Введи его только в своём кабинете до " +
        new Date(deadline).toLocaleString("ru-RU") +
        ".",
    );
    while (Date.now() < deadline) {
      const result = await post("/token", { deviceCode: challenge.deviceCode });
      if (result === null) {
        await delay(2000);
        continue;
      }
      const credential = memberCredential.parse(result);
      try {
        writeFileSync(path, JSON.stringify({ ...credential, origin }), {
          flag: "wx",
          mode: 0o600,
        });
      } catch {
        await post("/revoke", {}, credential.accessToken);
        fail();
      }
      console.log(
        "Чтение разрешено до " +
          new Date(credential.expiresAt).toLocaleString("ru-RU") +
          ".",
      );
      return;
    }
    fail();
  }
  async function read(command: unknown) {
    const credential = load();
    if (Date.parse(credential.expiresAt) <= Date.now()) fail();
    return post("/read", command, credential.accessToken);
  }
  async function revoke() {
    const credential = load();
    await post("/revoke", {}, credential.accessToken);
    if (load().accessToken === credential.accessToken) unlinkSync(path);
    console.log("Подключение отключено.");
  }
  return { connect, read, revoke };
}
