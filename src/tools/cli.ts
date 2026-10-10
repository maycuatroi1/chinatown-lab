/**
 * Shared pieces of the train, tournament and bench commands: option parsing, bots named on the command line, run
 * directories and JSON files. Node only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { BOT_NAMES } from "../bots/index.ts";
import { paramsToVector, parsePolicyParams, type PolicyParams } from "../bots/params.ts";
import type { BotRef } from "../sim/tournament.ts";

export function intOption(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`--${name} phải là số nguyên không âm, nhận "${raw}"`);
  return Number(raw);
}

export function numberOption(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(value)) throw new Error(`--${name} phải là một số, nhận "${raw}"`);
  return value;
}

/**
 * Parameters in a file: a vector, an object of named values (as best.json of npm run train), or a summary.json of
 * npm run train, whose best vector is taken.
 */
export function readParamsFile(path: string): PolicyParams {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`không đọc được file tham số ${path}: ${(error as Error).message}`);
  }
  const summary = json as { format?: unknown; best?: { params?: unknown } };
  if (summary !== null && typeof summary === "object" && summary.format === "chinatown-train-summary") {
    json = summary.best?.params;
  }
  try {
    return parsePolicyParams(json);
  } catch (error) {
    throw new Error(`file tham số ${path}: ${(error as Error).message}`);
  }
}

/**
 * A bot named on the command line: a registered bot (`heuristic`), a parameter file (`runs/x/best.json`, named by
 * the file name without .json, or by its folder when the file is best.json or summary.json), or `name=file`.
 */
export function botFromArg(arg: string): BotRef {
  const entry = arg.trim();
  if (entry.length === 0) throw new Error("tên bot rỗng");
  if ((BOT_NAMES as readonly string[]).includes(entry)) return { name: entry, bot: entry };
  const eq = entry.indexOf("=");
  const name = eq > 0 ? entry.slice(0, eq) : null;
  const path = eq > 0 ? entry.slice(eq + 1) : entry;
  if (!existsSync(path)) {
    throw new Error(`"${entry}" không là bot (có: ${BOT_NAMES.join(", ")}) cũng không là file tham số`);
  }
  const file = basename(path).replace(/\.json$/, "");
  const fallback = file === "best" || file === "summary" ? basename(dirname(resolve(path))) : file;
  return { name: name ?? fallback, vector: paramsToVector(readParamsFile(path)) };
}

export function botsFromArg(arg: string): BotRef[] {
  return arg.split(",").map(botFromArg);
}

/** Local time as YYYYMMDD-HHMMSS, for run directory names. */
export function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-` +
    `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  );
}

/** Creates `root/name`, or `root/name-2`, `root/name-3`, ... when it exists, and returns its path. */
export function freshDir(root: string, name: string): string {
  if (!/^[\w.-]+$/.test(name)) throw new Error(`tên lượt chạy chỉ gồm chữ, số, dấu chấm, gạch nối, gạch dưới; nhận "${name}"`);
  mkdirSync(root, { recursive: true });
  for (let k = 1; ; k++) {
    const dir = resolve(join(root, k === 1 ? name : `${name}-${k}`));
    try {
      mkdirSync(dir);
      return dir;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
}

/** Writes `value` as indented JSON with a final newline. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export const fmt = (x: number, digits = 3) => x.toFixed(digits);

/** A number with its sign, as "+12.3" or "-4.0". */
export function plus(x: number, digits = 1): string {
  return `${x >= 0 ? "+" : ""}${x.toFixed(digits)}`;
}

/** A signed number with its 95% half-width, as "+12.3 ± 4.5". */
export function signed(x: number, half: number, digits = 1): string {
  return `${plus(x, digits)} ± ${half.toFixed(digits)}`;
}
