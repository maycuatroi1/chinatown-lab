/**
 * Tournaments: the lineup rotates so every bot sits in every seat equally often, wins and relative scores add up as
 * by hand, a game task plays the game runGame plays, a worker pool gives the outcomes this thread gives, and
 * npm run tournament and npm run bench run end to end.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { botSeat, parametricSeat, parsePolicyParams, paramsToVector } from "../src/bots/index.ts";
import { runGame } from "../src/engine/agent.ts";
import { replayGame } from "../src/replay/replay.ts";
import { serializeReplay } from "../src/replay/serialize.ts";
import {
  contestantsOf,
  playTask,
  relativeScore,
  seatOf,
  summarizeTournament,
  tournamentTasks,
  type BotRef,
  type GameOutcome,
  type TournamentOptions,
} from "../src/sim/tournament.ts";
import { GamePool } from "../src/tools/pool.ts";

const LAB_ROOT = fileURLToPath(new URL("..", import.meta.url));

let work: string;
beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "chinatown-tournament-"));
});
afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

const run = (script: string, args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", script, ...args], { cwd: LAB_ROOT, encoding: "utf8" });

/** Timeout of the tests that play games: generous, for slow CI machines. */
const SLOW = 60_000;

const heuristic: BotRef = { name: "heuristic", bot: "heuristic" };
const random: BotRef = { name: "random", bot: "random" };
const bold: BotRef = { name: "bold", vector: paramsToVector(parsePolicyParams({ openingFraction: 0.6, holdFactor: 0.2 })) };

describe("tournamentTasks", () => {
  it("rotates the lineup so every bot sits in every seat equally often, on consecutive seeds", () => {
    const tasks = tournamentTasks({ players: 4, games: 6, seed: 10, lineup: [heuristic, random, bold], replays: 2 });
    expect(tasks.map((t) => t.seed)).toEqual([10, 11, 12, 13, 14, 15]);
    expect(tasks.map((t) => t.replay === true)).toEqual([true, true, false, false, false, false]);
    for (const name of ["heuristic", "random", "bold"]) {
      const bySeat = [0, 1, 2, 3].map((seat) => tasks.filter((t) => t.seats[seat]?.name === name).length);
      expect(bySeat, name).toEqual([2, 2, 2, 2]);
    }
    expect(tasks[1]?.seats.map((s) => s.name)).toEqual(["random", "bold", "heuristic", "random"]);
  });

  it("merges repeated names and refuses one name for two bots", () => {
    expect(contestantsOf([heuristic, random, heuristic]).map((c) => c.name)).toEqual(["heuristic", "random"]);
    expect(() => contestantsOf([heuristic, { name: "heuristic", bot: "random" }])).toThrow(/hai bot khác nhau/);
    expect(() => tournamentTasks({ players: 9, games: 1, seed: 1, lineup: [random] })).toThrow();
    expect(() => tournamentTasks({ players: 4, games: 0, seed: 1, lineup: [random] })).toThrow();
  });
});

describe("summarizeTournament", () => {
  it("adds up wins, shared wins and relative scores as by hand", () => {
    const a: BotRef = { name: "a", bot: "random" };
    const b: BotRef = { name: "b", bot: "random" };
    const options: TournamentOptions = { players: 3, games: 2, seed: 1, lineup: [a, b] };
    // Game 0 seats a, b, a; game 1 seats b, a, b.
    const outcomes: GameOutcome[] = [
      { seed: 1, score: [10, 20, 30], winners: [2], offers: 3, accepted: 1 },
      { seed: 2, score: [40, 40, 10], winners: [0, 1], offers: 1, accepted: 1 },
    ];
    expect(relativeScore([10, 20, 30], 0)).toBe(-15);
    const summary = summarizeTournament(options, outcomes);
    const [sa, sb] = summary.contestants;
    expect(sa).toMatchObject({ name: "a", bot: "random", games: 3, wins: 1.5, winRate: 0.5, relativeScore: 5 });
    expect(sb).toMatchObject({ name: "b", games: 3, wins: 0.5, relativeScore: -5 });
    expect(sa?.bySeat.map((s) => s.games)).toEqual([1, 1, 1]);
    expect(sa?.bySeat[2]).toMatchObject({ wins: 1, relativeScore: 15 });
    expect(summary.seats.map((s) => s.wins)).toEqual([0.5, 0.5, 1]);
    expect(summary.seats.reduce((x, s) => x + s.winRate, 0)).toBeCloseTo(1, 12);
    expect(summary).toMatchObject({ balanced: true, offersPerGame: 2, acceptedPerGame: 1, firstSeed: 1, lastSeed: 2 });
    expect(() => summarizeTournament(options, outcomes.slice(1))).toThrow();
  });
});

describe("playTask", () => {
  it("plays the game runGame plays and returns its replay", () => {
    const seats = [heuristic, random, bold];
    const outcome = playTask({ players: 3, seed: 9, seats, replay: true });
    const direct = runGame({ players: 3, seed: 9 }, seats.map(seatOf));
    expect(outcome).toMatchObject({ seed: 9, score: direct.result.score, winners: direct.result.winners });
    expect(outcome.replay).toBe(serializeReplay(direct.replay));
    const replay = JSON.parse(outcome.replay as string);
    expect(replay.seats.map((s: { bot: string }) => s.bot)).toEqual(["heuristic", "random", "bold"]);
    expect(replayGame(replay).result.score).toEqual(outcome.score);
    expect(playTask({ players: 3, seed: 9, seats }).replay).toBeUndefined();
  }, SLOW);

  it("plays a parameter vector as the parametric bot with that vector", () => {
    const seats = [heuristic, random, bold];
    const viaVector = playTask({ players: 3, seed: 12, seats, replay: true });
    const viaSeat = runGame({ players: 3, seed: 12 }, [botSeat("heuristic"), botSeat("random"), parametricSeat("bold", bold.vector as number[])]);
    expect(viaVector.replay).toBe(serializeReplay(viaSeat.replay));
  }, SLOW);

  it("gives the same outcomes in a pool of workers as in this thread", async () => {
    const tasks = tournamentTasks({ players: 3, games: 4, seed: 30, lineup: [heuristic, random, bold] });
    const pool = GamePool.create(2);
    try {
      expect(await pool.run(tasks)).toEqual(tasks.map(playTask));
    } finally {
      await pool.close();
    }
  }, SLOW);
});

describe("npm run tournament", () => {
  it("prints win rates and relative scores by seat, writes replays, and the same summary with any workers", () => {
    const params = join(work, "bold.json");
    writeFileSync(params, JSON.stringify(parsePolicyParams({ openingFraction: 0.6 })));
    const summaries: string[] = [];
    for (const workers of ["1", "2"]) {
      const out = join(work, `t${workers}`);
      const result = run("scripts/tournament.ts", [
        "--players", "3", "--games", "3", "--seed", "4", "--bots", `heuristic,random,${params}`,
        "--workers", workers, "--out", out,
      ]);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain("3 ván 3 người, seed 4 tới 6, xoay heuristic, random, bold");
      expect(result.stdout).toContain("KTC 95%");
      expect(result.stdout).toContain("bold @2");
      expect(result.stdout).toContain("ảnh hưởng của ghế");
      expect(result.stdout).toContain("ván mỗi giây");
      summaries.push(readFileSync(join(out, "summary.json"), "utf8"));
      const replays = readdirSync(join(out, "replays")).sort();
      expect(replays).toEqual(["4.replay.json", "5.replay.json", "6.replay.json"]);
      for (const file of replays) {
        const replay = JSON.parse(readFileSync(join(out, "replays", file), "utf8"));
        expect(replayGame(replay).config.seed).toBe(Number(file.split(".")[0]));
      }
      expect(JSON.parse(readFileSync(join(out, "timing.json"), "utf8")).gamesPerSecond).toBeGreaterThan(0);
    }
    expect(summaries[1]).toBe(summaries[0]);
    const summary = JSON.parse(summaries[0] as string);
    expect(summary.contestants.map((c: { name: string }) => c.name)).toEqual(["heuristic", "random", "bold"]);
    expect(summary.contestants[2].params.openingFraction).toBe(0.6);
  }, SLOW);

  it("exits 2 with the usage on a bad argument", () => {
    for (const args of [["--players", "9"], ["--bots", "nope"], ["--games", "0"], ["--workers", "0"], ["--frobnicate"]]) {
      const result = run("scripts/tournament.ts", [...args, "--out", join(work, "bad")]);
      expect(result.status, args.join(" ")).toBe(2);
      expect(result.stderr).toContain("Cách dùng");
    }
  }, SLOW);
});

describe("npm run bench", () => {
  it("prints games per second in this thread and with workers", () => {
    const result = run("scripts/bench.ts", ["--players", "3", "--games", "2", "--workers", "2", "--bots", "random"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("ván mỗi giây");
    expect(result.stdout).toMatch(/random\s+\d+\.\d\s+\d+\.\d\s+\d+\.\dx/);
  }, SLOW);
});
