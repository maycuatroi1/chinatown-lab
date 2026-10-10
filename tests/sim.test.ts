import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { replayGame } from "../src/replay/replay.ts";
import { gameSeed, runSeries } from "../src/sim/simulate.ts";
import { wilson } from "../src/sim/stats.ts";
import { randomSeats } from "./helpers.ts";

const LAB_ROOT = fileURLToPath(new URL("..", import.meta.url));

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "chinatown-sim-"));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const sim = (args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "scripts/sim.ts", ...args], { cwd: LAB_ROOT, encoding: "utf8" });

describe("runSeries", () => {
  it("plays every game with consecutive seeds and shares out the wins", () => {
    const seeds: number[] = [];
    const summary = runSeries({
      players: 3,
      games: 12,
      seed: 40,
      seats: randomSeats(3),
      onGame: (run) => seeds.push(run.game.config.seed),
    });
    expect(seeds).toEqual(Array.from({ length: 12 }, (_, i) => 40 + i));
    expect(summary.seats.reduce((a, s) => a + s.wins, 0)).toBeCloseTo(12, 10);
    for (const s of summary.seats) {
      expect(s.winRateCi.low).toBeLessThanOrEqual(s.winRate);
      expect(s.winRateCi.high).toBeGreaterThanOrEqual(s.winRate);
    }
    expect(gameSeed(4294967295, 1)).toBe(0);
  });

  it("computes the Wilson interval", () => {
    const ci = wilson(50, 100);
    expect(ci.low).toBeCloseTo(0.4038, 4);
    expect(ci.high).toBeCloseTo(0.5962, 4);
  });
});

describe("npm run sim", () => {
  it("plays games, reports no illegal move and writes one replay per game", () => {
    const out = join(work, "runs", "g.replay.json");
    const result = sim(["--players", "3", "--games", "2", "--seed", "5", "--out", out]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("2 ván 3 người, seed 5 tới 6");
    expect(result.stdout).toContain("nước đi bất hợp lệ: 0");
    for (const seed of [5, 6]) {
      const path = join(work, "runs", `g-${seed}.replay.json`);
      expect(existsSync(path)).toBe(true);
      expect(replayGame(JSON.parse(readFileSync(path, "utf8"))).config.seed).toBe(seed);
    }
  });

  it("writes the same bytes twice for the same seed and bots", () => {
    const a = join(work, "a.replay.json");
    const b = join(work, "b.replay.json");
    for (const out of [a, b]) {
      const result = sim(["--players", "4", "--games", "1", "--seed", "7", "--bots", "random,random,random,random", "--out", out]);
      expect(result.status, result.stderr).toBe(0);
    }
    expect(readFileSync(a).equals(readFileSync(b))).toBe(true);
  });

  it("exits 2 with the usage on a bad argument", () => {
    for (const args of [["--players", "9"], ["--bots", "nope"], ["--bots", "random,random"], ["--seed", "x"], ["--frobnicate"]]) {
      const result = sim(args);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr).toContain("Cách dùng");
    }
  });
});
