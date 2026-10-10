/**
 * npm run bench -- [--players N] [--games G] [--seed S] [--workers W] [--bots a,b,...]
 *
 * Measures games per second, in this thread and with a pool of W workers, for a few lineups (all random, heuristic
 * against random, all heuristic) or for the lineup given by --bots, and estimates the wall time of a tournament of
 * 2000 games. The games are tournament games (src/sim/tournament.ts), so the numbers are those npm run tournament
 * and npm run train get. A few games warm up each measure first and are not counted.
 */
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { isSeed } from "../src/engine/rng.ts";
import { RULES } from "../src/rules/index.ts";
import { playTask, tournamentTasks, type BotRef } from "../src/sim/tournament.ts";
import { botsFromArg, fmt, intOption } from "../src/tools/cli.ts";
import { GamePool, defaultWorkers } from "../src/tools/pool.ts";

const USAGE = `Cách dùng: npm run bench -- [tuỳ chọn]
  --players N   số người mỗi ván, ${RULES.players.min} tới ${RULES.players.max} (mặc định 4)
  --games G     số ván đo ở một luồng cho mỗi đội hình; với worker đo G x số worker ván (mặc định 40)
  --seed S      seed của ván đầu (mặc định 1)
  --workers N   số worker thread; 1 là chỉ đo một luồng (mặc định ${defaultWorkers()})
  --bots a,b    chỉ đo đội hình này (tên bot hoặc file tham số, như npm run tournament)`;

const OPTIONS = {
  players: { type: "string" },
  games: { type: "string" },
  seed: { type: "string" },
  workers: { type: "string" },
  bots: { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

const parse = () => parseArgs({ options: OPTIONS, strict: true, allowPositionals: false });

/** Size of the tournament the estimate is for. */
const TOURNAMENT_GAMES = 2000;

const bot = (name: string): BotRef => ({ name, bot: name });

function tasksFor(lineup: readonly BotRef[], players: number, games: number, seed: number) {
  return tournamentTasks({ players, games, seed, lineup });
}

async function main(): Promise<number> {
  let values: ReturnType<typeof parse>["values"];
  let players: number;
  let games: number;
  let seed: number;
  let workers: number;
  let lineups: BotRef[][];
  try {
    ({ values } = parse());
    if (values.help) {
      console.log(USAGE);
      return 0;
    }
    players = intOption("players", values.players, 4);
    if (players < RULES.players.min || players > RULES.players.max) {
      throw new Error(`--players phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
    }
    games = intOption("games", values.games, 40);
    if (games < 1) throw new Error("--games phải lớn hơn 0");
    seed = intOption("seed", values.seed, 1);
    if (!isSeed(seed)) throw new Error(`--seed phải từ 0 tới 4294967295, nhận ${seed}`);
    workers = intOption("workers", values.workers, defaultWorkers());
    if (workers < 1) throw new Error("--workers phải lớn hơn 0");
    lineups =
      values.bots === undefined
        ? [[bot("random")], [bot("heuristic"), ...Array.from({ length: players - 1 }, () => bot("random"))], [bot("heuristic")]]
        : [botsFromArg(values.bots)];
    for (const lineup of lineups) tasksFor(lineup, players, 1, seed);
  } catch (error) {
    console.error(`bench: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const pool = workers > 1 ? GamePool.create(workers) : null;
  console.log(
    `bench: ${players} người, seed ${seed}, ${games} ván một luồng` +
      (pool === null ? "" : `, ${games * workers} ván với ${workers} worker`) +
      ` (máy có ${availableParallelism()} luồng phần cứng)`,
  );
  console.log(`  ván mỗi giây:`);
  console.log(`  đội hình                                    1 luồng${pool === null ? "" : `   ${`${workers} worker`.padStart(14)}   tăng tốc`}`);
  let last: { single: number; parallel: number | null } | null = null;
  try {
    for (const lineup of lineups) {
      const warm = Math.min(games, 3);
      for (const task of tasksFor(lineup, players, warm, seed)) playTask(task);
      const tasks = tasksFor(lineup, players, games, seed);
      let started = performance.now();
      for (const task of tasks) playTask(task);
      const single = games / ((performance.now() - started) / 1000);

      let parallel: number | null = null;
      if (pool !== null) {
        await pool.run(tasksFor(lineup, players, workers * 2, seed));
        const many = tasksFor(lineup, players, games * workers, seed);
        started = performance.now();
        await pool.run(many);
        parallel = many.length / ((performance.now() - started) / 1000);
      }
      last = { single, parallel };
      const name = lineup.map((r) => r.name).join(",");
      console.log(
        `  ${name.padEnd(36)} ${fmt(single, 1).padStart(14)}` +
          (parallel === null ? "" : `   ${fmt(parallel, 1).padStart(14)}   ${fmt(parallel / single, 1)}x`),
      );
    }
  } catch (error) {
    const e = error as Error;
    console.error(`bench: ${e.name === "IllegalActionError" ? "nước đi bất hợp lệ: " : ""}${e.message}`);
    return 1;
  } finally {
    await pool?.close();
  }
  if (last !== null) {
    const name = (lineups[lineups.length - 1] as BotRef[]).map((r) => r.name).join(",");
    console.log(
      `  ${TOURNAMENT_GAMES} ván ${name}: khoảng ${fmt(TOURNAMENT_GAMES / last.single, 0)} s một luồng` +
        (last.parallel === null ? "" : `, ${fmt(TOURNAMENT_GAMES / last.parallel, 0)} s với ${workers} worker`),
    );
  }
  return 0;
}

process.exitCode = await main();
