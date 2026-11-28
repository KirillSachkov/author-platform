import { readFileSync } from "node:fs";
import { z } from "zod";
import { configureAuthor } from "./modules/identity/index.js";

const action = z.enum(["grant", "revoke"]).parse(process.argv[2]);
const email = z.email().parse(readFileSync(0, "utf8").trim().toLowerCase());
if (!(await configureAuthor(action, email))) {
  console.error(
    "Операция не применена. Проверь подтверждение почты и текущее назначение автора.",
  );
  process.exitCode = 1;
}
