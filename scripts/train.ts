/**
 * npm run train -- [--generations G] [--population P] [--games-per-eval E] [--seed S] [--players N] [--workers W] ...
 *
 * Evolves the parameter vector of the parametric bot by self-play (src/sim/evolve.ts) and writes
 * runs/<run-id>/summary.json (config, ranking of every generation, final stage, best vector), best.json (the best
 * vector as named values, which npm run tournament and parsePolicyParams read) and timing.json (wall time, games per
 * second, workers, command). The same options give the same summary.json and best.json byte for byte, whatever
 * the number of workers; everything that depends on the machine is in timing.json.
 */
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_POLICY_PARAMS, POLICY_PARAM_NAMES } from "../src/bots/params.ts";
import { DEFAULT_MAX_TRADE_ROUNDS } from "../src/engine/game.ts";
import { isSeed } from "../src/engine/rng.ts";
import { RULES } from "../src/rules/index.ts";
import {
  resolveTrainConfig,
  train,
  type GenerationSummary,
  type RankedCandidate,
  type StageSummary,
  type TrainOptions,
} from "../src/sim/evolve.ts";
import { botsFromArg, fmt, freshDir, intOption, numberOption, plus, signed, stamp, writeJson } from "../src/tools/cli.ts";
import { GamePool, defaultWorkers } from "../src/tools/pool.ts";

const USAGE = `Cách dùng: npm run train -- [tuỳ chọn]
  --generations N      số thế hệ (mặc định 10)
  --population N       số cá thể mỗi thế hệ (mặc định 12)
  --games-per-eval N   số ván mỗi cá thể chơi trong một thế hệ (mặc định 40)
  --seed S             seed của lượt chạy, 0 tới 4294967295 (mặc định 1)
  --players N          số người mỗi ván, ${RULES.players.min} tới ${RULES.players.max} (mặc định 4)
  --workers N          số worker thread chơi song song; 1 là chơi ngay trong tiến trình (mặc định ${defaultWorkers()})
  --elite N            số cá thể tốt nhất giữ nguyên sang thế hệ sau (mặc định một phần tư số cá thể)
  --sigma X            bước đột biến ở thế hệ 0, theo phần của khoảng mỗi tham số (mặc định 0.15)
  --sigma-decay X      hệ số nhân bước đột biến sau mỗi thế hệ (mặc định 0.85)
  --mutation-rate X    xác suất đột biến từng tham số (mặc định 0.25)
  --crossover-rate X   xác suất lai hai cha mẹ (mặc định 0.5)
  --hall-of-fame N     số nhà vô địch của các thế hệ trước làm đối thủ (mặc định 3)
  --opponents a,b      đối thủ cố định: tên bot hoặc file tham số, [tên=]file (mặc định heuristic,random)
  --final-games N      số ván mỗi ứng viên ở vòng cuối, 0 là bỏ vòng cuối (mặc định gấp đôi --games-per-eval)
  --fitness F          relative (điểm tương đối, mặc định) hoặc wins (tỉ lệ thắng)
  --max-trade-rounds R số vòng giao dịch tối đa mỗi năm (mặc định ${DEFAULT_MAX_TRADE_ROUNDS})
  --run-id ID          tên thư mục kết quả (mặc định train-<thời điểm>-s<seed>)
  --runs-dir DIR       thư mục chứa các lượt chạy (mặc định runs)`;

const OPTIONS = {
  generations: { type: "string" },
  population: { type: "string" },
  "games-per-eval": { type: "string" },
  seed: { type: "string" },
  players: { type: "string" },
  workers: { type: "string" },
  elite: { type: "string" },
  sigma: { type: "string" },
  "sigma-decay": { type: "string" },
  "mutation-rate": { type: "string" },
  "crossover-rate": { type: "string" },
  "hall-of-fame": { type: "string" },
  opponents: { type: "string" },
  "final-games": { type: "string" },
  fitness: { type: "string" },
  "max-trade-rounds": { type: "string" },
  "run-id": { type: "string" },
  "runs-dir": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

function describe(r: RankedCandidate): string {
  return (
    `${r.id} (${r.origin}) điểm tương đối ${signed(r.relativeScore, r.relativeScoreHalfWidth)}, ` +
    `thắng ${fmt(r.winRate)} [${fmt(r.winRateCi.low)}, ${fmt(r.winRateCi.high)}]`
  );
}

function printStage(label: string, stage: StageSummary): void {
  const ranking = stage.ranking;
  const mean = ranking.reduce((a, r) => a + r.relativeScore, 0) / ranking.length;
  console.log(
    `${label}: ${ranking.length} ứng viên x ${stage.gamesPerCandidate} ván, seed ${stage.firstSeed} tới ${stage.lastSeed}, ` +
      `đối thủ ${stage.opponents.join(", ")}`,
  );
  console.log(`  nhất ${describe(ranking[0] as RankedCandidate)}; điểm tương đối trung bình các ứng viên ${plus(mean)}`);
}

function printRanking(stage: StageSummary): void {
  console.log("  hạng  ứng viên   nguồn      điểm tương đối   tỉ lệ thắng  KTC 95%");
  for (const r of stage.ranking) {
    console.log(
      `  ${String(r.rank).padEnd(5)} ${r.id.padEnd(10)} ${r.origin.padEnd(10)} ${signed(r.relativeScore, r.relativeScoreHalfWidth).padEnd(16)} ` +
        `${fmt(r.winRate)}        [${fmt(r.winRateCi.low)}, ${fmt(r.winRateCi.high)}]`,
    );
  }
}

const parse = () => parseArgs({ options: OPTIONS, strict: true, allowPositionals: false });

async function main(): Promise<number> {
  let values: ReturnType<typeof parse>["values"];
  try {
    ({ values } = parse());
  } catch (error) {
    console.error(`train: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  let options: TrainOptions;
  let workers: number;
  let runId: string;
  try {
    const seed = intOption("seed", values.seed, 1);
    if (!isSeed(seed)) throw new Error(`--seed phải từ 0 tới 4294967295, nhận ${seed}`);
    const fitness = values.fitness ?? "relative";
    if (fitness !== "relative" && fitness !== "wins") throw new Error(`--fitness phải là relative hoặc wins, nhận "${fitness}"`);
    const players = intOption("players", values.players, 4);
    if (players < RULES.players.min || players > RULES.players.max) {
      throw new Error(`--players phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
    }
    workers = intOption("workers", values.workers, defaultWorkers());
    if (workers < 1) throw new Error("--workers phải lớn hơn 0");
    const gamesPerEval = intOption("games-per-eval", values["games-per-eval"], 40);
    options = {
      generations: intOption("generations", values.generations, 10),
      population: intOption("population", values.population, 12),
      gamesPerEval,
      seed,
      players,
      ...(values.elite === undefined ? {} : { elite: intOption("elite", values.elite, 1) }),
      sigma: numberOption("sigma", values.sigma, 0.15),
      sigmaDecay: numberOption("sigma-decay", values["sigma-decay"], 0.85),
      mutationRate: numberOption("mutation-rate", values["mutation-rate"], 0.25),
      crossoverRate: numberOption("crossover-rate", values["crossover-rate"], 0.5),
      hallOfFame: intOption("hall-of-fame", values["hall-of-fame"], 3),
      ...(values.opponents === undefined ? {} : { opponents: botsFromArg(values.opponents) }),
      finalGames: intOption("final-games", values["final-games"], 2 * gamesPerEval),
      fitness,
      maxTradeRounds: intOption("max-trade-rounds", values["max-trade-rounds"], DEFAULT_MAX_TRADE_ROUNDS),
    };
    runId = values["run-id"] ?? `train-${stamp()}-s${seed}`;
    // Validate every option before creating the run directory or the workers.
    resolveTrainConfig(options);
  } catch (error) {
    console.error(`train: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const dir = freshDir(values["runs-dir"] ?? "runs", runId);
  const pool = GamePool.create(workers);
  const started = performance.now();
  const startedAt = new Date().toISOString();
  console.log(
    `train: ${options.generations} thế hệ x ${options.population} cá thể x ${options.gamesPerEval} ván, ` +
      `${options.players} người, seed ${options.seed}, ${pool.size} luồng chơi`,
  );
  let summary;
  try {
    const run = train(options, {
      onGeneration: (g: GenerationSummary) => printStage(`thế hệ ${g.generation + 1}/${options.generations}`, g),
      onFinal: (f: StageSummary) => {
        printStage("vòng cuối", f);
        printRanking(f);
      },
    });
    let step = run.next();
    while (!step.done) step = run.next(await pool.run(step.value.tasks));
    summary = step.value;
  } catch (error) {
    const e = error as Error;
    console.error(`train: ${e.name === "IllegalActionError" ? "nước đi bất hợp lệ: " : ""}${e.message}`);
    return 1;
  } finally {
    await pool.close();
  }
  const seconds = (performance.now() - started) / 1000;

  writeJson(join(dir, "summary.json"), summary);
  writeJson(join(dir, "best.json"), summary.best.params);
  writeJson(join(dir, "timing.json"), {
    startedAt,
    seconds,
    games: summary.games,
    gamesPerSecond: summary.games / seconds,
    workers: pool.size,
    command: ["npm", "run", "train", "--", ...process.argv.slice(2)].join(" "),
  });

  const best = summary.best;
  console.log(`tốt nhất: ${describe(best)}`);
  const changed = POLICY_PARAM_NAMES.filter((n) => best.params[n] !== DEFAULT_POLICY_PARAMS[n]);
  if (changed.length === 0) console.log("  trùng vector mặc định (bot heuristic)");
  for (const n of changed) console.log(`  ${n.padEnd(17)} ${String(DEFAULT_POLICY_PARAMS[n]).padStart(7)} -> ${best.params[n]}`);
  console.log(`  ${summary.games} ván, ${fmt(seconds, 1)} s, ${fmt(summary.games / seconds, 1)} ván mỗi giây`);
  const shown = relative(process.cwd(), dir) || dir;
  console.log(`  ${join(shown, "summary.json")}, ${join(shown, "best.json")}, ${join(shown, "timing.json")}`);
  return 0;
}

process.exitCode = await main();
