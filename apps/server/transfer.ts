import { transferCommand } from "../../packages/contracts/transfer.js";
import { runOperator } from "./operator.js";
import { executeTransfer } from "./modules/transfer/index.js";

await runOperator(transferCommand, "invalid_transfer", executeTransfer);
