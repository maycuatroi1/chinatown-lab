/**
 * Games as plain data, and tournaments between bots. A game task names its bots by `BotRef` (a registered bot, or
 * the policy bot with a parameter vector), so a task can be posted to a worker thread, played there by `playTask`
 * and its outcome posted back. Browser-safe: no Node API.
 *
 * A tournament rotates a lineup of K bots over the N seats: in game i, seat s gets lineup entry (i + s) mod K, so
 * over any K consecutive games every entry sits in every seat exactly once. Game i has seed S + i, as in
 * `runSeries`. Every bot is measured by its win rate (a game won jointly by k seats counts 1/k for each) with its
 * Wilson 95% interval, and by its relative score: its score minus the mean score of the other seats at the table,
 * with the half-width of the normal 95% interval of the mean. Both are also split by seat.
 */
import { runGame, type SeatSpec } from "../engine/agent.ts";
import { resolveConfig } from "../engine/game.ts";
import { botSeat } from "../bots/index.ts";
import { paramsFromVector, type PolicyParams } from "../bots/params.ts";
import { policyBot } from "../bots/policy.ts";
import { serializeReplay } from "../replay/serialize.ts";
import { gameSeed } from "./simulate.ts";
import { meanWithHalfWidth, wilson, type Interval } from "./stats.ts";

/** A bot by name: a registered bot (`random`, `heuristic`, ...), or the policy bot with a parameter vector. */
export type BotRef =
  | { readonly name: string; readonly bot: string }
  | { readonly name: string; readonly vector: readonly number[] };

/** The seat spec of `ref`; the name goes into the replay. */
export function seatOf(ref: BotRef): SeatSpec {
  if ("vector" in ref) return { name: ref.name, create: policyBot(paramsFromVector(ref.vector)) };
  return { name: ref.name, create: botSeat(ref.bot).create };
}

/** True when `a` and `b` are the same bot. */
export function sameBot(a: BotRef, b: BotRef): boolean {
  if ("vector" in a && "vector" in b) return a.vector.length === b.vector.length && a.vector.every((x, i) => x === b.vector[i]);
  if ("bot" in a && "bot" in b) return a.bot === b.bot;
  return false;
}

/** One game to play: plain data, so it crosses to a worker thread. */
export interface GameTask {
  readonly players: number;
  readonly seed: number;
  /** The bot of each seat. */
  readonly seats: readonly BotRef[];
  readonly maxTradeRounds?: number;
  /** Also return the replay of the game, as `serializeReplay` writes it. */
  readonly replay?: boolean;
}

/** What a game task gives back. */
export interface GameOutcome {
  readonly seed: number;
  readonly score: readonly number[];
  /** Seats in first place, ascending. */
  readonly winners: readonly number[];
  readonly offers: number;
  readonly accepted: number;
  readonly replay?: string;
}

/** Plays `task`. An illegal decision throws `IllegalActionError`. */
export function playTask(task: GameTask): GameOutcome {
  const run = runGame(
    {
      players: task.players,
      seed: task.seed,
      ...(task.maxTradeRounds === undefined ? {} : { maxTradeRounds: task.maxTradeRounds }),
    },
    task.seats.map(seatOf),
  );
  let offers = 0;
  let accepted = 0;
  for (const e of run.replay.events) {
    if (e.type !== "offer") continue;
    offers++;
    if (e.accepted) accepted++;
  }
  return {
    seed: task.seed,
    score: [...run.result.score],
    winners: [...run.result.winners],
    offers,
    accepted,
    ...(task.replay === true ? { replay: serializeReplay(run.replay) } : {}),
  };
}

// ----------------------------------------------------------------------------- measures

/** Share of the win of `seat`: 1/k when it is one of k winners, else 0. */
export function winShare(outcome: GameOutcome, seat: number): number {
  return outcome.winners.includes(seat) ? 1 / outcome.winners.length : 0;
}

/** Score of `seat` minus the mean score of the other seats. */
export function relativeScore(score: readonly number[], seat: number): number {
  const own = score[seat] as number;
  const others = score.reduce((a, b) => a + b, 0) - own;
  return own - others / (score.length - 1);
}

/** How a bot did over the games it sat in. */
export interface Performance {
  /** Games the bot sat in; a bot in two seats of one game counts twice. */
  readonly games: number;
  readonly wins: number;
  readonly winRate: number;
  /** Wilson 95% interval of the win rate. */
  readonly winRateCi: Interval;
  /** Mean of score minus the mean score of the other seats. */
  readonly relativeScore: number;
  /** Half-width of the normal 95% interval of the mean relative score. */
  readonly relativeScoreHalfWidth: number;
  readonly meanScore: number;
  readonly meanScoreHalfWidth: number;
}

/** Wins, relative scores and scores of one bot, added game by game in a fixed order. */
export class Tally {
  private wins = 0;
  private readonly relative: number[] = [];
  private readonly scores: number[] = [];

  add(outcome: GameOutcome, seat: number): void {
    this.wins += winShare(outcome, seat);
    this.relative.push(relativeScore(outcome.score, seat));
    this.scores.push(outcome.score[seat] as number);
  }

  performance(): Performance {
    const games = this.scores.length;
    const relative = meanWithHalfWidth(this.relative);
    const score = meanWithHalfWidth(this.scores);
    return {
      games,
      wins: this.wins,
      winRate: games === 0 ? 0 : this.wins / games,
      winRateCi: wilson(this.wins, games),
      relativeScore: relative.mean,
      relativeScoreHalfWidth: relative.half,
      meanScore: score.mean,
      meanScoreHalfWidth: score.half,
    };
  }
}

// ----------------------------------------------------------------------------- tournaments

export interface TournamentOptions {
  readonly players: number;
  readonly games: number;
  readonly seed: number;
  /** Bots in rotation order. An entry may repeat; entries with the same name must be the same bot. */
  readonly lineup: readonly BotRef[];
  readonly maxTradeRounds?: number;
  /** Return the replays of the first this many games (default 0). */
  readonly replays?: number;
}

export interface SeatPerformance extends Performance {
  readonly seat: number;
}

export interface ContestantSummary extends Performance {
  readonly name: string;
  /** The registered bot, or `parametric` for a parameter vector. */
  readonly bot: string;
  /** The parameters, for a parameter vector. */
  readonly params?: PolicyParams;
  /** The same measures, seat by seat. */
  readonly bySeat: readonly SeatPerformance[];
}

export interface TournamentSummary {
  readonly players: number;
  readonly games: number;
  readonly firstSeed: number;
  readonly lastSeed: number;
  readonly maxTradeRounds: number;
  readonly maxOfferParties: number;
  /** Names of the lineup, in rotation order. */
  readonly lineup: readonly string[];
  /** True when the games are a multiple of the lineup, so every entry sat in every seat equally often. */
  readonly balanced: boolean;
  /** One entry per distinct name, in lineup order. */
  readonly contestants: readonly ContestantSummary[];
  /** Effect of the seat: every game, whoever sat there. Win rates add up to 1. */
  readonly seats: readonly SeatPerformance[];
  readonly offersPerGame: number;
  readonly acceptedPerGame: number;
}

/** Distinct bots of `lineup` by name, in lineup order; throws when one name stands for two bots. */
export function contestantsOf(lineup: readonly BotRef[]): BotRef[] {
  const out: BotRef[] = [];
  for (const ref of lineup) {
    if (ref.name.length === 0) throw new RangeError("tên bot phải khác rỗng");
    const seen = out.find((c) => c.name === ref.name);
    if (seen === undefined) out.push(ref);
    else if (!sameBot(seen, ref)) throw new RangeError(`tên "${ref.name}" dùng cho hai bot khác nhau`);
  }
  return out;
}

function checkTournament(options: TournamentOptions): void {
  const { games, lineup } = options;
  resolveConfig({ players: options.players, seed: options.seed, ...(options.maxTradeRounds === undefined ? {} : { maxTradeRounds: options.maxTradeRounds }) });
  if (!Number.isInteger(games) || games < 1) throw new RangeError(`số ván phải là số nguyên dương, nhận ${games}`);
  if (lineup.length === 0) throw new RangeError("cần ít nhất một bot");
  const replays = options.replays ?? 0;
  if (!Number.isInteger(replays) || replays < 0) throw new RangeError(`số replay phải là số nguyên không âm, nhận ${replays}`);
  contestantsOf(lineup);
}

/** The games of a tournament: game i has seed S + i and seat s gets lineup entry (i + s) mod K. */
export function tournamentTasks(options: TournamentOptions): GameTask[] {
  checkTournament(options);
  const { players, games, seed, lineup } = options;
  const replays = options.replays ?? 0;
  return Array.from({ length: games }, (_, i) => ({
    players,
    seed: gameSeed(seed, i),
    seats: Array.from({ length: players }, (_, s) => lineup[(i + s) % lineup.length] as BotRef),
    ...(options.maxTradeRounds === undefined ? {} : { maxTradeRounds: options.maxTradeRounds }),
    ...(i < replays ? { replay: true } : {}),
  }));
}

/** Sums up the outcomes of `tournamentTasks(options)`, given in task order. */
export function summarizeTournament(options: TournamentOptions, outcomes: readonly GameOutcome[]): TournamentSummary {
  const tasks = tournamentTasks(options);
  if (outcomes.length !== tasks.length) throw new RangeError(`cần ${tasks.length} kết quả, nhận ${outcomes.length}`);
  const { players } = options;
  const contestants = contestantsOf(options.lineup);
  const overall = new Map(contestants.map((c) => [c.name, new Tally()]));
  const bySeat = new Map(contestants.map((c) => [c.name, Array.from({ length: players }, () => new Tally())]));
  const seatTallies = Array.from({ length: players }, () => new Tally());
  let offers = 0;
  let accepted = 0;
  tasks.forEach((task, i) => {
    const outcome = outcomes[i] as GameOutcome;
    if (outcome.seed !== task.seed) throw new RangeError(`kết quả ${i} có seed ${outcome.seed}, cần ${task.seed}`);
    task.seats.forEach((ref, seat) => {
      overall.get(ref.name)?.add(outcome, seat);
      bySeat.get(ref.name)?.[seat]?.add(outcome, seat);
      seatTallies[seat]?.add(outcome, seat);
    });
    offers += outcome.offers;
    accepted += outcome.accepted;
  });
  const config = resolveConfig({
    players,
    seed: options.seed,
    ...(options.maxTradeRounds === undefined ? {} : { maxTradeRounds: options.maxTradeRounds }),
  });
  return {
    players,
    games: options.games,
    firstSeed: gameSeed(options.seed, 0),
    lastSeed: gameSeed(options.seed, options.games - 1),
    maxTradeRounds: config.maxTradeRounds,
    maxOfferParties: config.maxOfferParties,
    lineup: options.lineup.map((r) => r.name),
    balanced: options.games % options.lineup.length === 0,
    contestants: contestants.map((ref) => ({
      name: ref.name,
      bot: "vector" in ref ? "parametric" : ref.bot,
      ...("vector" in ref ? { params: paramsFromVector(ref.vector) } : {}),
      ...(overall.get(ref.name) as Tally).performance(),
      bySeat: (bySeat.get(ref.name) as Tally[]).map((t, seat) => ({ seat, ...t.performance() })),
    })),
    seats: seatTallies.map((t, seat) => ({ seat, ...t.performance() })),
    offersPerGame: offers / options.games,
    acceptedPerGame: accepted / options.games,
  };
}
