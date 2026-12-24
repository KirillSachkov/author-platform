import { rosterCommand } from "../../packages/contracts/transfer-roster.js";
import { runOperator } from "./operator.js";
import { executeRoster } from "./modules/transfer/index.js";

await runOperator(rosterCommand, "invalid_roster", executeRoster);
