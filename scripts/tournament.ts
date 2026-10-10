/**
 * npm run tournament -- --bots a,b,c [--players N] [--games G] [--seed S] [--workers W] [--replays K] [--out dir]
 *
 * Plays a tournament between bots named on the command line: registered bots, or parameter files such as
 * runs/<run-id>/best.json of npm run train ([name=]file). The lineup rotates over the seats: in game i, seat s gets
 * bot (i + s) mod K, and game i has seed S + i. Prints, for every bot, win rate with its Wilson 95% interval and
 * relative score (score minus the mean of the other seats) with its 95% interval, overall and seat by seat, then the
 * effect of the seat itself. Writes <out>/summary.json (the same bytes for the same options, whatever the number of
 * workers), <out>/timing.json, and the replays of the first K games as <out>/replays/<seed>.replay.json. Exit code 1
 * on an illegal decision.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_MAX_TRADE_ROUNDS } from "../src/engine/game.ts";
import { isSeed } from "../src/engine/rng.ts";
import { RULES } from "../src/rules/index.ts";
import {
  summarizeTournament,
  tournamentTasks,
  type BotRef,
  type Performance,
  type TournamentOptions,
} from "../src/sim/tournament.ts";
import { botsFromArg, fmt, freshDir, intOption, signed, stamp, writeJson } from "../src/tools/cli.ts";
import { GamePool, defaultWorkers } from "../src/tools/pool.ts";

const USAGE = `Cách dùng: npm run tournament -- --bots a,b,... [tuỳ chọn]
  --bots a,b,...       các bot theo thứ tự xoay: tên bot (random, heuristic, parametric) hoặc file tham số,
                       [tên=]file, như runs/<run-id>/best.json của npm run train (mặc định heuristic,random)
  --players N          số người mỗi ván, ${RULES.players.min} tới ${RULES.players.max} (mặc định 4)
  --games G            số ván (mặc định 100); chia hết cho số bot thì mọi bot ngồi mọi ghế như nhau
  --seed S             seed của ván đầu, 0 tới 4294967295 (mặc định 1); ván i có seed S + i
  --workers N          số worker thread chơi song song; 1 là chơi ngay trong tiến trình (mặc định ${defaultWorkers()})
  --replays K          ghi replay của K ván đầu (mặc định bằng số bot)
  --out DIR            thư mục kết quả (mặc định runs/tournament-<thời điểm>-s<seed>)
  --max-trade-rounds R số vòng giao dịch tối đa mỗi năm (mặc định ${DEFAULT_MAX_TRADE_ROUNDS})`;

const OPTIONS = {
  bots: { type: "string" },
  players: { type: "string" },
  games: { type: "string" },
  seed: { type: "string" },
  workers: { type: "string" },
  replays: { type: "string" },
  out: { type: "string" },
  "max-trade-rounds": { type: "string" },
  help: { type: "boolean", short: "h" },
} as const;

const parse = () => parseArgs({ options: OPTIONS, strict: true, allowPositionals: false });

function row(label: string, p: Performance): string {
  return (
    `  ${label.padEnd(18)} ${String(p.games).padStart(6)}  ${fmt(p.wins, 2).padStart(8)}  ${fmt(p.winRate)}   ` +
    `[${fmt(p.winRateCi.low)}, ${fmt(p.winRateCi.high)}]  ${signed(p.relativeScore, p.relativeScoreHalfWidth).padStart(15)}  ` +
    `${fmt(p.meanScore, 1).padStart(6)} ± ${fmt(p.meanScoreHalfWidth, 1)}`
  );
}

const HEADER = "  bot                   ván    thắng  tỉ lệ   KTC 95%              điểm tương đối  điểm TB";

async function main(): Promise<number> {
  let values: ReturnType<typeof parse>["values"];
  try {
    ({ values } = parse());
  } catch (error) {
    console.error(`tournament: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  let options: TournamentOptions;
  let workers: number;
  try {
    const seed = intOption("seed", values.seed, 1);
    if (!isSeed(seed)) throw new Error(`--seed phải từ 0 tới 4294967295, nhận ${seed}`);
    const players = intOption("players", values.players, 4);
    if (players < RULES.players.min || players > RULES.players.max) {
      throw new Error(`--players phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
    }
    const games = intOption("games", values.games, 100);
    if (games < 1) throw new Error("--games phải lớn hơn 0");
    workers = intOption("workers", values.workers, defaultWorkers());
    if (workers < 1) throw new Error("--workers phải lớn hơn 0");
    const lineup: BotRef[] = botsFromArg(values.bots ?? "heuristic,random");
    options = {
      players,
      games,
      seed,
      lineup,
      maxTradeRounds: intOption("max-trade-rounds", values["max-trade-rounds"], DEFAULT_MAX_TRADE_ROUNDS),
      replays: Math.min(games, intOption("replays", values.replays, lineup.length)),
    };
    tournamentTasks(options);
  } catch (error) {
    console.error(`tournament: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const dir = values.out === undefined ? freshDir("runs", `tournament-${stamp()}-s${options.seed}`) : values.out;
  const pool = GamePool.create(workers);
  const started = performance.now();
  const startedAt = new Date().toISOString();
  let outcomes;
  try {
    outcomes = await pool.run(tournamentTasks(options));
  } catch (error) {
    const e = error as Error;
    console.error(`tournament: ${e.name === "IllegalActionError" ? "nước đi bất hợp lệ: " : ""}${e.message}`);
    return 1;
  } finally {
    await pool.close();
  }
  const seconds = (performance.now() - started) / 1000;
  const summary = summarizeTournament(options, outcomes);

  const replays: string[] = [];
  outcomes.forEach((o) => {
    if (o.replay === undefined) return;
    const path = join(dir, "replays", `${o.seed}.replay.json`);
    mkdirSync(join(dir, "replays"), { recursive: true });
    writeFileSync(path, o.replay, "utf8");
    replays.push(path);
  });
  writeJson(join(dir, "summary.json"), summary);
  writeJson(join(dir, "timing.json"), {
    startedAt,
    seconds,
    games: summary.games,
    gamesPerSecond: summary.games / seconds,
    workers: pool.size,
    command: ["npm", "run", "tournament", "--", ...process.argv.slice(2)].join(" "),
  });

  console.log(
    `tournament: ${summary.games} ván ${summary.players} người, seed ${summary.firstSeed}` +
      (summary.games > 1 ? ` tới ${summary.lastSeed}` : "") +
      `, xoay ${summary.lineup.join(", ")}` +
      (summary.balanced ? "" : ` (số ván không chia hết cho ${summary.lineup.length}: các ghế không đều nhau)`),
  );
  console.log(HEADER);
  for (const c of summary.contestants) console.log(row(c.name, c));
  console.log("theo ghế:");
  console.log(HEADER);
  for (const c of summary.contestants) {
    for (const s of c.bySeat) if (s.games > 0) console.log(row(`${c.name} @${s.seat}`, s));
  }
  console.log("ảnh hưởng của ghế (mọi bot):");
  console.log(HEADER.replace("bot  ", "ghế  "));
  for (const s of summary.seats) console.log(row(`ghế ${s.seat}`, s));
  console.log(
    `  mỗi ván: ${fmt(summary.offersPerGame, 1)} offer, ${fmt(summary.acceptedPerGame, 1)} được nhận; nước đi bất hợp lệ: 0`,
  );
  console.log(`  ${fmt(seconds, 2)} s, ${fmt(summary.games / seconds, 1)} ván mỗi giây, ${pool.size} luồng chơi`);
  const shown = relative(process.cwd(), dir) || dir;
  console.log(`  ${join(shown, "summary.json")}, ${join(shown, "timing.json")}`);
  const first = replays[0];
  if (first !== undefined) {
    console.log(`  ${replays.length} replay: ${relative(process.cwd(), first)}${replays.length > 1 ? " ..." : ""}`);
  }
  return 0;
}

process.exitCode = await main();
