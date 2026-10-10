/**
 * npm run sync-rules [-- --harness <dir>] [-- --check]
 *
 * Copies spec/rules.json and spec/golden-cases.json of chinatown-harness into rules/ byte for byte. The harness
 * is looked up at --harness, then $CHINATOWN_HARNESS, then ../chinatown-harness next to this repo. With --check
 * nothing is written and the exit code is 1 when rules/ differs from the harness.
 */
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { syncRules, type SyncStatus } from "../src/tools/sync-rules.ts";

const LAB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const STATUS_LABEL: Record<SyncStatus, string> = {
  updated: "đã chép",
  unchanged: "không đổi",
  differs: "khác harness",
};

function main(): number {
  let values: { harness?: string | undefined; check?: boolean | undefined; help?: boolean | undefined };
  try {
    ({ values } = parseArgs({
      options: {
        harness: { type: "string" },
        check: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`sync-rules: ${(error as Error).message}`);
    return 2;
  }
  if (values.help) {
    console.log("Cách dùng: npm run sync-rules [-- --harness <thư mục harness>] [-- --check]");
    return 0;
  }

  const harnessDir = resolve(values.harness ?? process.env.CHINATOWN_HARNESS ?? join(LAB_ROOT, "..", "chinatown-harness"));
  const destDir = join(LAB_ROOT, "rules");
  try {
    const results = syncRules({ harnessDir, destDir, check: values.check ?? false });
    console.log(`sync-rules: harness ở ${harnessDir}`);
    for (const r of results) {
      const path = relative(LAB_ROOT, join(destDir, r.name));
      console.log(`  ${path.padEnd(24)} ${STATUS_LABEL[r.status].padEnd(12)} sha256 ${r.sha256}`);
    }
    if (results.some((r) => r.status === "differs")) {
      console.error("sync-rules: rules/ khác spec/ của harness; chạy npm run sync-rules để chép lại.");
      return 1;
    }
    return 0;
  } catch (error) {
    console.error(`sync-rules: ${(error as Error).message}`);
    return 1;
  }
}

process.exitCode = main();
