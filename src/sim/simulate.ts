/**
 * Runs a series of games and sums them up. Game i of a series with base seed S has seed S + i (mod 2^32), so any
 * single game can be rerun alone with --seed S + i --games 1. Browser-safe: no Node API.
 */
import { runGame, type GameRun, type SeatSpec } from "../engine/agent.ts";
import { resolveConfig } from "../engine/game.ts";
import { MAX_SEED } from "../engine/rng.ts";
import { meanWithHalfWidth, wilson, type Interval } from "./stats.ts";

export interface SeriesOptions {
  readonly players: number;
  readonly games: number;
  readonly seed: number;
  readonly seats: readonly SeatSpec[];
  readonly maxTradeRounds?: number;
  readonly maxOfferParties?: number;
  /** Called after each game, for example to write its replay. */
  readonly onGame?: (run: GameRun, index: number) => void;
}

export interface SeatSummary {
  readonly seat: number;
  readonly bot: string;
  /** Games won; a game won jointly by k seats counts 1/k for each. */
  readonly wins: number;
  readonly winRate: number;
  /** Wilson 95% interval of the win rate. */
  readonly winRateCi: Interval;
  readonly meanScore: number;
  /** Half-width of the normal 95% interval of the mean score. */
  readonly meanScoreHalfWidth: number;
}

export interface SeriesSummary {
  readonly players: number;
  readonly games: number;
  readonly firstSeed: number;
  readonly lastSeed: number;
  readonly maxTradeRounds: number;
  readonly maxOfferParties: number;
  readonly seats: readonly SeatSummary[];
  readonly offersPerGame: number;
  readonly acceptedPerGame: number;
  readonly placementsPerGame: number;
}

/** Seed of game `index` of a series that starts at `seed`. */
export function gameSeed(seed: number, index: number): number {
  return (seed + index) % (MAX_SEED + 1);
}

export function runSeries(options: SeriesOptions): SeriesSummary {
  const { players, games, seed, seats } = options;
  if (!Number.isInteger(games) || games < 1) throw new RangeError(`số ván phải là số nguyên dương, nhận ${games}`);
  if (seats.length !== players) throw new RangeError(`cần ${players} bot, nhận ${seats.length}`);
  const config = resolveConfig({
    players,
    seed,
    ...(options.maxTradeRounds === undefined ? {} : { maxTradeRounds: options.maxTradeRounds }),
    ...(options.maxOfferParties === undefined ? {} : { maxOfferParties: options.maxOfferParties }),
  });

  const wins = new Array<number>(players).fill(0);
  const scores: number[][] = Array.from({ length: players }, () => []);
  let offers = 0;
  let accepted = 0;
  let placements = 0;
  for (let i = 0; i < games; i++) {
    const run = runGame({ ...config, seed: gameSeed(seed, i) }, seats);
    for (const w of run.result.winners) wins[w] = (wins[w] ?? 0) + 1 / run.result.winners.length;
    run.result.score.forEach((score, seat) => scores[seat]?.push(score));
    for (const e of run.replay.events) {
      if (e.type === "offer") {
        offers++;
        if (e.accepted) accepted++;
      } else if (e.type === "place") placements += e.placements.length;
    }
    options.onGame?.(run, i);
  }

  return {
    players,
    games,
    firstSeed: gameSeed(seed, 0),
    lastSeed: gameSeed(seed, games - 1),
    maxTradeRounds: config.maxTradeRounds,
    maxOfferParties: config.maxOfferParties,
    seats: seats.map((s, seat) => {
      const w = wins[seat] ?? 0;
      const { mean, half } = meanWithHalfWidth(scores[seat] ?? []);
      return {
        seat,
        bot: s.name,
        wins: w,
        winRate: w / games,
        winRateCi: wilson(w, games),
        meanScore: mean,
        meanScoreHalfWidth: half,
      };
    }),
    offersPerGame: offers / games,
    acceptedPerGame: accepted / games,
    placementsPerGame: placements / games,
  };
}
