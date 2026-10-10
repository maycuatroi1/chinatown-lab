/**
 * Copies spec/rules.json and spec/golden-cases.json from chinatown-harness into rules/, byte for byte.
 *
 * The harness owns the rules-spec seam: the lab never edits rules/ by hand, it re-syncs. After copying, the
 * files are parsed with the lab's loaders so a spec change the lab cannot read is reported here, not later in a
 * test. Node only; the browser build reads the committed copies through src/rules/.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseGoldenCases, parseRules, SpecError } from "../rules/schema.ts";

/** Spec files the lab vendors, each with the loader that must accept it. */
export const SPEC_FILES = [
  { name: "rules.json", parse: parseRules },
  { name: "golden-cases.json", parse: parseGoldenCases },
] as const;

export type SyncStatus = "updated" | "unchanged" | "differs";

export interface SyncResult {
  /** File name inside rules/, such as "rules.json". */
  readonly name: string;
  /** updated: copied; unchanged: already identical; differs: check mode found a different copy. */
  readonly status: SyncStatus;
  /** sha256 of the harness file, hex. */
  readonly sha256: string;
}

export interface SyncOptions {
  /** Root of a chinatown-harness checkout, the directory that holds spec/. */
  readonly harnessDir: string;
  /** Directory that receives the copies, normally <lab>/rules. */
  readonly destDir: string;
  /** Compare only; write nothing. */
  readonly check?: boolean;
}

/** The harness or one of its spec files is missing. */
export class HarnessNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HarnessNotFoundError";
  }
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function sameBytes(a: string, b: string): boolean {
  return isFile(b) && readFileSync(a).equals(readFileSync(b));
}

/**
 * Syncs (or, with `check`, compares) the vendored spec files.
 *
 * Throws `HarnessNotFoundError` before touching `destDir` when the harness or a spec file is missing, and
 * `SpecError` when a harness file is not something the lab can load (in sync mode the copy has already been made,
 * so rules/ matches the harness and the loader in src/rules/schema.ts is what needs to follow).
 */
export function syncRules(options: SyncOptions): SyncResult[] {
  const harnessDir = resolve(options.harnessDir);
  const destDir = resolve(options.destDir);
  const specDir = join(harnessDir, "spec");
  const hint =
    "Clone chinatown-harness cạnh chinatown-lab, hoặc chỉ đường dẫn bằng --harness <thư mục> hay biến môi trường " +
    `CHINATOWN_HARNESS. ${basename(destDir)}/ giữ nguyên.`;

  if (!existsSync(harnessDir) || !statSync(harnessDir).isDirectory()) {
    throw new HarnessNotFoundError(`không thấy harness: thư mục ${harnessDir} không tồn tại. ${hint}`);
  }
  const missing = SPEC_FILES.map((f) => `spec/${f.name}`).filter((rel) => !isFile(join(harnessDir, rel)));
  if (missing.length > 0) {
    throw new HarnessNotFoundError(
      `không thấy harness ở ${harnessDir}: thiếu ${missing.join(", ")}. ${hint}`,
    );
  }

  const results: SyncResult[] = [];
  for (const file of SPEC_FILES) {
    const src = join(specDir, file.name);
    const dest = join(destDir, file.name);
    const digest = sha256(src);
    let status: SyncStatus;
    if (sameBytes(src, dest)) {
      status = "unchanged";
    } else if (options.check) {
      status = "differs";
    } else {
      mkdirSync(destDir, { recursive: true });
      const tmp = `${dest}.tmp-${process.pid}`;
      try {
        copyFileSync(src, tmp);
        renameSync(tmp, dest);
      } finally {
        rmSync(tmp, { force: true });
      }
      if (sha256(dest) !== digest) {
        throw new Error(`chép ${src} sang ${dest} nhưng sha256 không khớp`);
      }
      status = "updated";
    }
    results.push({ name: file.name, status, sha256: digest });
  }

  for (const file of SPEC_FILES) {
    const src = join(specDir, file.name);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(src, "utf8"));
    } catch (error) {
      throw new SpecError(src, [`JSON không đọc được: ${(error as Error).message}`]);
    }
    file.parse(raw, src);
  }
  return results;
}
