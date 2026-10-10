/**
 * npm run replay-schema [-- --check]
 *
 * Writes schemas/replay.schema.json from the zod schema in src/replay/schema.ts. With --check nothing is written
 * and the exit code is 1 when the committed file is out of date.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { replayJsonSchema } from "../src/replay/schema.ts";

const LAB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SCHEMA_PATH = join(LAB_ROOT, "schemas", "replay.schema.json");

function main(): number {
  let check = false;
  try {
    ({
      values: { check = false },
    } = parseArgs({ options: { check: { type: "boolean" } }, strict: true, allowPositionals: false }));
  } catch (error) {
    console.error(`replay-schema: ${(error as Error).message}`);
    return 2;
  }
  const text = replayJsonSchema();
  const current = existsSync(SCHEMA_PATH) ? readFileSync(SCHEMA_PATH, "utf8") : null;
  const path = relative(LAB_ROOT, SCHEMA_PATH);
  if (current === text) {
    console.log(`replay-schema: ${path} không đổi`);
    return 0;
  }
  if (check) {
    console.error(`replay-schema: ${path} cũ so với src/replay/schema.ts; chạy npm run replay-schema`);
    return 1;
  }
  mkdirSync(dirname(SCHEMA_PATH), { recursive: true });
  writeFileSync(SCHEMA_PATH, text, "utf8");
  console.log(`replay-schema: đã ghi ${path}`);
  return 0;
}

process.exitCode = main();
