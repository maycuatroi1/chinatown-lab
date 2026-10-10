import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SpecError } from "../src/rules/schema.ts";
import { HarnessNotFoundError, syncRules } from "../src/tools/sync-rules.ts";

const LAB_ROOT = fileURLToPath(new URL("..", import.meta.url));
const committed = (name: string) => readFileSync(join(LAB_ROOT, "rules", name));

/** Same JSON as the committed copy, different bytes: three-space indent and CRLF line ends. */
function reformatted(name: string): Buffer {
  const text = JSON.stringify(JSON.parse(committed(name).toString("utf8")), null, 3).replace(/\n/g, "\r\n");
  return Buffer.from(`${text}\r\n`, "utf8");
}

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "chinatown-sync-"));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function makeHarness(files: Partial<Record<"rules.json" | "golden-cases.json", Buffer>>): string {
  const harness = join(work, "harness");
  mkdirSync(join(harness, "spec"), { recursive: true });
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(harness, "spec", name), bytes);
  return harness;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

describe("syncRules", () => {
  it("copies both spec files byte for byte, then reports them unchanged", () => {
    const rules = reformatted("rules.json");
    const golden = reformatted("golden-cases.json");
    const harnessDir = makeHarness({ "rules.json": rules, "golden-cases.json": golden });
    const destDir = join(work, "lab", "rules");

    expect(syncRules({ harnessDir, destDir })).toEqual([
      { name: "rules.json", status: "updated", sha256: sha256(rules) },
      { name: "golden-cases.json", status: "updated", sha256: sha256(golden) },
    ]);
    expect(readFileSync(join(destDir, "rules.json")).equals(rules)).toBe(true);
    expect(readFileSync(join(destDir, "golden-cases.json")).equals(golden)).toBe(true);

    const again = syncRules({ harnessDir, destDir });
    expect(again.map((r) => r.status)).toEqual(["unchanged", "unchanged"]);
  });

  it("in check mode reports a different copy and writes nothing", () => {
    const harnessDir = makeHarness({
      "rules.json": reformatted("rules.json"),
      "golden-cases.json": committed("golden-cases.json"),
    });
    const destDir = join(work, "lab", "rules");
    mkdirSync(destDir, { recursive: true });
    writeFileSync(join(destDir, "rules.json"), committed("rules.json"));

    const results = syncRules({ harnessDir, destDir, check: true });
    expect(results.map((r) => r.status)).toEqual(["differs", "differs"]);
    expect(readFileSync(join(destDir, "rules.json")).equals(committed("rules.json"))).toBe(true);
    expect(existsSync(join(destDir, "golden-cases.json"))).toBe(false);
  });

  it("fails with a clear message and leaves rules/ alone when the harness is missing", () => {
    const harnessDir = join(work, "no-harness");
    const destDir = join(work, "lab", "rules");
    expect(() => syncRules({ harnessDir, destDir })).toThrow(HarnessNotFoundError);
    expect(() => syncRules({ harnessDir, destDir })).toThrow(
      new RegExp(`không thấy harness.*${harnessDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*--harness.*CHINATOWN_HARNESS`),
    );
    expect(existsSync(destDir)).toBe(false);
  });

  it("names the spec file the harness lacks", () => {
    const harnessDir = makeHarness({ "rules.json": committed("rules.json") });
    const destDir = join(work, "lab", "rules");
    expect(() => syncRules({ harnessDir, destDir })).toThrow(/thiếu spec\/golden-cases\.json/);
    expect(existsSync(destDir)).toBe(false);
  });

  it("copies a spec the lab cannot load, then reports why", () => {
    const raw = JSON.parse(committed("rules.json").toString("utf8"));
    raw.spec_version = 2;
    const rules = Buffer.from(JSON.stringify(raw), "utf8");
    const harnessDir = makeHarness({ "rules.json": rules, "golden-cases.json": committed("golden-cases.json") });
    const destDir = join(work, "lab", "rules");

    expect(() => syncRules({ harnessDir, destDir })).toThrow(SpecError);
    expect(() => syncRules({ harnessDir, destDir })).toThrow(/spec_version/);
    expect(readFileSync(join(destDir, "rules.json")).equals(rules)).toBe(true);
  });
});

describe("npm run sync-rules", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/sync-rules.ts", ...args], {
      cwd: LAB_ROOT,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });

  it("exits 1 with the lookup hint when --harness points nowhere", () => {
    const missing = join(work, "no-harness");
    const result = run(["--harness", missing]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("không thấy harness");
    expect(result.stderr).toContain(missing);
    expect(result.stdout).toBe("");
  });

  it("reads CHINATOWN_HARNESS when --harness is absent", () => {
    const missing = join(work, "env-harness");
    const result = run([], { CHINATOWN_HARNESS: missing });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(missing);
  });

  it("checks the committed copy against a harness without writing", () => {
    const same = makeHarness({
      "rules.json": committed("rules.json"),
      "golden-cases.json": committed("golden-cases.json"),
    });
    const ok = run(["--check", "--harness", same]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("không đổi");

    writeFileSync(join(same, "spec", "rules.json"), reformatted("rules.json"));
    const before = committed("rules.json");
    const differs = run(["--check", "--harness", same]);
    expect(differs.status).toBe(1);
    expect(differs.stdout).toContain("khác harness");
    expect(committed("rules.json").equals(before)).toBe(true);
  });
});
