import { Client } from "pg";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function prepareLayout() {
  const directory = join(
    process.env.MATERIAL_OBJECT_ROOT || "/var/lib/material-objects",
    "00000106-0000-4000-8000-000000000015",
  );
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(
      join(directory, "00000106-0000-4000-8000-000000000099"),
      "Место:\nВремя:\nЧто слышно:\n",
      { flag: "wx" },
    );
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST"))
      throw error;
  }
  // The fixture uses temporary functions and owns its transaction.
  const client = new Client({ connectionTimeoutMillis: 3000 });
  await client.connect();
  try {
    await client.query(
      await readFile("tools/scenarios/course-layout.psql", "utf8"),
    );
  } finally {
    await client.end();
  }
}
