/**
 * Self-play evolution: the same options give the same summary; every candidate of a stage plays the same seeds and
 * lineups with its seat rotating; the ranking, the elite, the champions among the opponents and the final stage work
 * as src/sim/evolve.ts says; mutation stays in bounds; and npm run train writes the same summary.json with any
 * number of workers, with a best.json the bots read.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_POLICY_PARAMS,
  DEFAULT_POLICY_VECTOR,
  POLICY_PARAM_NAMES,
  POLICY_PARAM_SPECS,
  parsePolicyParams,
  type PolicyParams,
} from "../src/bots/index.ts";
import { Rng } from "../src/engine/rng.ts";
import {
  gaussian,
  mutateVector,
  normalizeVector,
  resolveTrainConfig,
  train,
  trainSync,
  type TrainBatch,
  type TrainOptions,
} from "../src/sim/evolve.ts";
import type { BotRef } from "../src/sim/tournament.ts";

const LAB_ROOT = fileURLToPath(new URL("..", import.meta.url));

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "chinatown-train-"));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const random: BotRef = { name: "random", bot: "random" };

/** Timeout of the tests that play games: generous, for slow CI machines. */
const SLOW = 60_000;

// A vector that hoards lots and tiles (high holdFactor) makes the placement search of the valuation module slow,
// most of all with three players; seed 7 draws none in its first generations, so the tests stay fast.
const SMALL: TrainOptions = {
  players: 4,
  generations: 2,
  population: 4,
  gamesPerEval: 3,
  seed: 7,
  finalGames: 3,
  opponents: [random],
};

function inBounds(params: PolicyParams): boolean {
  return POLICY_PARAM_SPECS.every((s) => {
    const v = params[s.name];
    return v >= s.min && v <= s.max && (!("integer" in s) || Number.isInteger(v));
  });
}

describe("train", () => {
  it("gives the same summary for the same options", () => {
    expect(JSON.stringify(trainSync(SMALL))).toBe(JSON.stringify(trainSync(SMALL)));
  }, SLOW);

  it("plays every candidate of a stage on the same seeds and lineups, its seat rotating", () => {
    const options: TrainOptions = { ...SMALL, opponents: [random, { name: "heuristic", bot: "heuristic" }] };
    const batch = train(options).next().value as TrainBatch;
    expect(batch.stage).toBe("generation");
    expect(batch.generation).toBe(0);
    expect(batch.tasks).toHaveLength(4 * 3);
    for (let j = 0; j < 3; j++) {
      const games = [0, 1, 2, 3].map((c) => batch.tasks[c * 3 + j]);
      expect(new Set(games.map((t) => t?.seed)).size).toBe(1);
      const others = (t: TrainBatch["tasks"][number] | undefined) => t?.seats.filter((_, s) => s !== j % 4).map((s) => s.name);
      games.forEach((t, c) => {
        expect(t?.seats[j % 4]?.name).toBe(`g0-${c}`);
        expect(others(t)).toEqual(others(games[0]));
      });
    }
    // Opponents fill the other seats in turn from the pool.
    expect(batch.tasks[0]?.seats.map((s) => s.name)).toEqual(["g0-0", "random", "heuristic", "random"]);
    expect(batch.tasks[1]?.seats.map((s) => s.name)).toEqual(["heuristic", "g0-0", "random", "heuristic"]);
  });

  it("ranks, keeps the elite, plays past champions and ends with a final stage", () => {
    const summary = trainSync(SMALL);
    const config = resolveTrainConfig(SMALL);
    expect(summary.config).toEqual(config);
    expect(config.elite).toBe(1);
    expect(summary.generations).toHaveLength(2);
    const [g0, g1] = summary.generations;
    expect(g0?.ranking.find((r) => r.id === "g0-0")).toMatchObject({ origin: "default", params: DEFAULT_POLICY_PARAMS });
    for (const g of summary.generations) {
      expect(g.ranking.map((r) => r.rank)).toEqual([1, 2, 3, 4]);
      for (let i = 1; i < g.ranking.length; i++) {
        expect((g.ranking[i - 1]?.fitness as number) >= (g.ranking[i]?.fitness as number)).toBe(true);
      }
      for (const r of g.ranking) {
        expect(inBounds(r.params), r.id).toBe(true);
        expect(r.fitness).toBe(r.relativeScore);
        expect(r.games).toBe(3);
      }
    }
    const champion0 = g0?.ranking[0];
    expect(g1?.opponents).toEqual(["random", champion0?.id]);
    expect(g1?.sigma).toBeCloseTo(0.15 * 0.85, 12);
    const elite = g1?.ranking.find((r) => r.origin === "elite");
    expect(elite?.parents).toEqual([champion0?.id]);
    expect(elite?.params).toEqual(champion0?.params);

    const final = summary.final;
    expect(final?.opponents).toEqual(["random"]);
    expect(final?.gamesPerCandidate).toBe(3);
    expect(final?.ranking.some((r) => r.origin === "default")).toBe(true);
    expect(final?.ranking.map((r) => r.id)).toContain(champion0?.id);
    expect(summary.best).toEqual(final?.ranking[0]);
    expect(summary.games).toBe(2 * 4 * 3 + (final?.ranking.length as number) * 3);

    const noFinal = trainSync({ ...SMALL, finalGames: 0 });
    expect(noFinal.final).toBeNull();
    expect(noFinal.best).toEqual(noFinal.generations[1]?.ranking[0]);
  }, SLOW);

  it("ranks by win rate with --fitness wins", () => {
    const summary = trainSync({ ...SMALL, generations: 1, fitness: "wins", finalGames: 0 });
    const ranking = summary.generations[0]?.ranking ?? [];
    for (const r of ranking) expect(r.fitness).toBe(r.winRate);
    for (let i = 1; i < ranking.length; i++) {
      expect((ranking[i - 1]?.winRate as number) >= (ranking[i]?.winRate as number)).toBe(true);
    }
  }, SLOW);

  it("refuses options out of range", () => {
    expect(() => resolveTrainConfig({ ...SMALL, population: 1 })).toThrow();
    expect(() => resolveTrainConfig({ ...SMALL, elite: 4 })).toThrow();
    expect(() => resolveTrainConfig({ ...SMALL, gamesPerEval: 0 })).toThrow();
    expect(() => resolveTrainConfig({ ...SMALL, players: 6 })).toThrow();
    expect(() => resolveTrainConfig({ ...SMALL, sigma: -1 })).toThrow();
    expect(() => resolveTrainConfig({ ...SMALL, opponents: [] })).toThrow();
  });
});

describe("mutation", () => {
  it("draws the same numbers for the same seed, with mean 0 and variance 1", () => {
    const a = Rng.create(3, 1);
    const b = Rng.create(3, 1);
    const draws = Array.from({ length: 4000 }, () => gaussian(a));
    expect(draws.slice(0, 50)).toEqual(Array.from({ length: 50 }, () => gaussian(b)));
    const mean = draws.reduce((x, y) => x + y, 0) / draws.length;
    const variance = draws.reduce((x, y) => x + (y - mean) ** 2, 0) / draws.length;
    expect(Math.abs(mean)).toBeLessThan(0.06);
    expect(Math.abs(variance - 1)).toBeLessThan(0.08);
  });

  it("touches one entry at rate 0, most entries at rate 1, and stays in bounds", () => {
    const rng = Rng.create(8, 2);
    const base = normalizeVector(DEFAULT_POLICY_VECTOR);
    expect(base).toEqual([...DEFAULT_POLICY_VECTOR]);
    for (let k = 0; k < 200; k++) {
      const child = mutateVector(base, 0.5, 0, rng);
      expect(child.filter((x, i) => x !== base[i]).length).toBeLessThanOrEqual(1);
      expect(inBounds(parsePolicyParams(child))).toBe(true);
      expect(normalizeVector(child)).toEqual(child);
    }
    const wide = mutateVector(base, 1, 1, Rng.create(9, 2));
    expect(wide.filter((x, i) => x !== base[i]).length).toBeGreaterThan(8);
  });
});

describe("npm run train", () => {
  const train = (args: string[]) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/train.ts", ...args], { cwd: LAB_ROOT, encoding: "utf8" });
  const ARGS = [
    "--players", "4", "--generations", "2", "--population", "3", "--games-per-eval", "3", "--final-games", "2",
    "--opponents", "random", "--seed", "11", "--runs-dir",
  ];

  it("writes the same summary.json with one or two workers, a best.json the bots read and a separate timing", () => {
    const one = train([...ARGS, work, "--run-id", "one", "--workers", "1"]);
    expect(one.status, one.stderr).toBe(0);
    const two = train([...ARGS, work, "--run-id", "one", "--workers", "2"]);
    expect(two.status, two.stderr).toBe(0);
    expect(one.stdout).toContain("thế hệ 2/2");
    expect(one.stdout).toContain("vòng cuối");
    expect(one.stdout).toContain("ván mỗi giây");
    // The second run with the same id goes to one-2 instead of overwriting.
    const a = readFileSync(join(work, "one", "summary.json"), "utf8");
    const b = readFileSync(join(work, "one-2", "summary.json"), "utf8");
    expect(b).toBe(a);
    expect(readFileSync(join(work, "one-2", "best.json"), "utf8")).toBe(readFileSync(join(work, "one", "best.json"), "utf8"));
    const summary = JSON.parse(a);
    expect(summary.format).toBe("chinatown-train-summary");
    expect(summary.generations).toHaveLength(2);
    const best = parsePolicyParams(JSON.parse(readFileSync(join(work, "one", "best.json"), "utf8")));
    expect(best).toEqual(summary.best.params);
    expect(Object.keys(best)).toEqual([...POLICY_PARAM_NAMES]);
    const timing = JSON.parse(readFileSync(join(work, "one-2", "timing.json"), "utf8"));
    expect(timing).toMatchObject({ workers: 2, games: summary.games });
    expect(timing.gamesPerSecond).toBeGreaterThan(0);
    expect(a).not.toContain("seconds");
  }, SLOW);

  it("exits 2 with the usage on a bad argument", () => {
    for (const args of [["--population", "1"], ["--players", "9"], ["--fitness", "fast"], ["--opponents", "nope"], ["--sigma", "x"], ["--frobnicate"]]) {
      const result = train([...args, "--runs-dir", work]);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr).toContain("Cách dùng");
    }
  }, SLOW);
});
