/**
 * npm run sim -- [--players N] [--games G] [--seed S] [--bots a,b,c] [--out file] [--max-trade-rounds R]
 *
 * Plays G games of N players between the named bots and prints wins, win rate with its Wilson 95% interval and
 * mean score by seat. Game i has seed S + i. With --out, writes each game's replay: to the file itself for one
 * game, to <file without .replay.json>-<seed>.replay.json for several. Exit code 1 on an illegal decision.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { BOT_NAMES, botSeat } from "../src/bots/index.ts";
import type { SeatSpec } from "../src/engine/agent.ts";
import { DEFAULT_MAX_TRADE_ROUNDS, IllegalActionError } from "../src/engine/game.ts";
import { isSeed } from "../src/engine/rng.ts";
import { serializeReplay } from "../src/replay/serialize.ts";
import { RULES } from "../src/rules/index.ts";
import { runSeries } from "../src/sim/simulate.ts";

const USAGE = `Cách dùng: npm run sim -- [--players N] [--games G] [--seed S] [--bots a,b,...] [--out file] [--max-trade-rounds R]
  --players            số người, ${RULES.players.min} tới ${RULES.players.max} (mặc định 4)
  --games              số ván (mặc định 1)
  --seed               seed của ván đầu, số nguyên 0 tới 4294967295 (mặc định 1); ván i có seed S + i
  --bots               một tên cho mọi ghế hoặc một tên cho từng ghế, cách nhau bằng dấu phẩy (mặc định random);
                       có: ${BOT_NAMES.join(", ")}
  --out                ghi replay: một ván thì ghi vào đúng file đó, nhiều ván thì <file>-<seed>.replay.json
  --max-trade-rounds   số vòng giao dịch tối đa mỗi năm (mặc định ${DEFAULT_MAX_TRADE_ROUNDS})`;

function intOption(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`--${name} phải là số nguyên không âm, nhận "${raw}"`);
  return Number(raw);
}

function replayPath(out: string, seed: number, single: boolean): string {
  if (single) return resolve(out);
  const stem = out.replace(/\.replay\.json$/, "").replace(/\.json$/, "");
  return resolve(`${stem}-${seed}.replay.json`);
}

const fmt = (x: number, digits = 3) => x.toFixed(digits);

function main(): number {
  let values: Record<string, string | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      options: {
        players: { type: "string" },
        games: { type: "string" },
        seed: { type: "string" },
        bots: { type: "string" },
        out: { type: "string" },
        "max-trade-rounds": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    console.error(`sim: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  let players: number;
  let games: number;
  let seed: number;
  let maxTradeRounds: number;
  let names: string[];
  let seats: SeatSpec[];
  try {
    players = intOption("players", values.players as string | undefined, 4);
    games = intOption("games", values.games as string | undefined, 1);
    seed = intOption("seed", values.seed as string | undefined, 1);
    maxTradeRounds = intOption("max-trade-rounds", values["max-trade-rounds"] as string | undefined, DEFAULT_MAX_TRADE_ROUNDS);
    if (!isSeed(seed)) throw new Error(`--seed phải từ 0 tới 4294967295, nhận ${seed}`);
    if (games < 1) throw new Error("--games phải lớn hơn 0");
    if (players < RULES.players.min || players > RULES.players.max) {
      throw new Error(`--players phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
    }
    if (maxTradeRounds < 1) throw new Error("--max-trade-rounds phải lớn hơn 0");
    names = ((values.bots as string | undefined) ?? "random").split(",").map((n) => n.trim());
    if (names.length === 1) names = new Array<string>(players).fill(names[0] as string);
    if (names.length !== players) throw new Error(`--bots có ${names.length} tên nhưng --players là ${players}`);
    seats = names.map(botSeat);
  } catch (error) {
    console.error(`sim: ${(error as Error).message}\n${USAGE}`);
    return 2;
  }

  const out = values.out as string | undefined;
  const written: string[] = [];
  const started = performance.now();
  let summary;
  try {
    summary = runSeries({
      players,
      games,
      seed,
      seats,
      maxTradeRounds,
      onGame: (run) => {
        if (out === undefined) return;
        const path = replayPath(out, run.game.config.seed, games === 1);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, serializeReplay(run.replay), "utf8");
        written.push(path);
      },
    });
  } catch (error) {
    if (error instanceof IllegalActionError) {
      console.error(`sim: nước đi bất hợp lệ: ${error.message}`);
      return 1;
    }
    console.error(`sim: ${(error as Error).message}`);
    return 1;
  }
  const seconds = (performance.now() - started) / 1000;

  console.log(
    `sim: ${summary.games} ván ${summary.players} người, seed ${summary.firstSeed}` +
      (summary.games > 1 ? ` tới ${summary.lastSeed}` : "") +
      `, tối đa ${summary.maxTradeRounds} vòng giao dịch mỗi năm, offer tối đa ${summary.maxOfferParties} bên`,
  );
  console.log("  ghế  bot            thắng   tỉ lệ thắng  KTC 95%           điểm TB");
  for (const s of summary.seats) {
    console.log(
      `  ${String(s.seat).padEnd(4)} ${s.bot.padEnd(14)} ${fmt(s.wins, 2).padStart(7)}   ${fmt(s.winRate)}        ` +
        `[${fmt(s.winRateCi.low)}, ${fmt(s.winRateCi.high)}]    ${fmt(s.meanScore, 1)} ± ${fmt(s.meanScoreHalfWidth, 1)}`,
    );
  }
  console.log(
    `  mỗi ván: ${fmt(summary.offersPerGame, 1)} offer, ${fmt(summary.acceptedPerGame, 1)} được nhận, ` +
      `${fmt(summary.placementsPerGame, 1)} ô được đặt`,
  );
  console.log("  nước đi bất hợp lệ: 0");
  console.log(`  ${fmt(seconds, 2)} s, ${fmt(summary.games / seconds, 1)} ván mỗi giây`);
  if (written.length === 1) console.log(`  replay: ${written[0]}`);
  else if (written.length > 1) console.log(`  ${written.length} replay: ${written[0]} ... ${written[written.length - 1]}`);
  return 0;
}

process.exitCode = main();
