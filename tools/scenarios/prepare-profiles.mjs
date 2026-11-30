// Run inside the API deployment using its existing protected configuration.
import { openProfileSpace } from "../../dist/apps/server/modules/stand/index.js";
await openProfileSpace(true);
console.log("Проверочные профили подготовлены.");
process.exit(0);
