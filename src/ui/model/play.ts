/**
 * A game against the bots with one human seat, for the play mode (#choi).
 *
 * The engine (`Game`) runs the rules. The bots of src/bots answer the requests of their seats with the random
 * stream `runGame` would give them, so a session whose human decides as a bot would plays the very game npm run sim
 * plays. The human seat's requests wait for `submit`, which the engine checks like any decision: an illegal one
 * throws `IllegalActionError` and leaves the game where it was.
 *
 * The session keeps what the coach needs, and only from the human's side of the table: the coach's report on every
 * offer the human proposes or answers, made from the observation the human had when deciding, and the human's
 * observation when each year's trade phase began, from which the summary finds the missed deal of the year. Both
 * are observations of the human seat (`observe`), so they hold the board, every hand, the public offers and the
 * human's own money, and never the money of the other seats. The played game is a replay like any other. Pure: no
 * DOM, so Vitest covers it.
 */
import { BOT_NAMES, botSeat } from "../../bots/index.ts";
import { decide, type Agent } from "../../engine/agent.ts";
import { LOT_COUNT, SHOP_IDS, type ShopId } from "../../engine/board.ts";
import { Game, lotTradable } from "../../engine/game.ts";
import { observe } from "../../engine/observation.ts";
import { Rng, STREAM, isSeed } from "../../engine/rng.ts";
import type { Decision, DecisionRequest, GameResult, Observation, PublicTrade } from "../../engine/types.ts";
import type { Replay } from "../../replay/schema.ts";
import { RULES } from "../../rules/index.ts";
import { Rational } from "../../valuation/index.ts";
import { missedDeal, tryCoach, type CoachReport, type MissedDeal } from "./coach.ts";
import { seatLabel } from "./labels.ts";
import type { OfferEvent } from "./timeline.ts";

/** Name of the human seat in the replay, next to the bot names. */
export const HUMAN_NAME = "human";
/** Bot of the other seats unless the setup names one. */
export const DEFAULT_OPPONENT = "heuristic";

export interface PlaySetup {
  readonly players: number;
  readonly seed: number;
  /** The human's seat, from 0. */
  readonly human: number;
  /** One bot name for every other seat, or one per other seat in seat order. */
  readonly bots: readonly string[];
}

/** A setup the session cannot start from. */
export class PlaySetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaySetupError";
  }
}

/** Seat names of the game: the bots in seat order with `HUMAN_NAME` in the human's seat. Throws `PlaySetupError`. */
export function seatNamesOf(setup: PlaySetup): string[] {
  const { players, seed, human } = setup;
  if (!Number.isInteger(players) || players < RULES.players.min || players > RULES.players.max) {
    throw new PlaySetupError(`số người phải từ ${RULES.players.min} tới ${RULES.players.max}`);
  }
  if (!isSeed(seed)) throw new PlaySetupError("seed phải là số nguyên từ 0 tới 4294967295");
  if (!Number.isInteger(human) || human < 0 || human >= players) {
    throw new PlaySetupError(`ghế của bạn phải từ 0 tới ${players - 1}`);
  }
  let bots = setup.bots.map((b) => b.trim()).filter((b) => b.length > 0);
  if (bots.length === 0) bots = [DEFAULT_OPPONENT];
  if (bots.length === 1) bots = new Array<string>(players - 1).fill(bots[0] as string);
  if (bots.length !== players - 1) {
    throw new PlaySetupError(`cần ${players - 1} tên bot cho các ghế khác, nhận ${bots.length}`);
  }
  const unknown = bots.filter((b) => !BOT_NAMES.includes(b));
  if (unknown.length > 0) throw new PlaySetupError(`không có bot ${unknown.join(", ")}; có: ${BOT_NAMES.join(", ")}`);
  const names: string[] = [];
  for (let seat = 0, i = 0; seat < players; seat++) names.push(seat === human ? HUMAN_NAME : (bots[i++] as string));
  return names;
}

/** An offer the human proposed or answered, with the coach's report from the human's observation at that moment. */
export interface CoachedOffer {
  /** Index of the offer in the game's offer history. */
  readonly index: number;
  readonly year: number;
  readonly round: number;
  readonly proposer: number;
  readonly report: CoachReport;
}

/** A coached offer and how it ended. */
export interface DealReview extends CoachedOffer {
  readonly accepted: boolean;
  readonly responses: PublicTrade["responses"];
  /** W minus the W of the fair split. */
  readonly gap: Rational;
}

export interface PlaySummary {
  readonly result: GameResult;
  readonly replay: Replay;
  /** Every offer the human proposed or answered, in order. */
  readonly offers: readonly DealReview[];
  /** The accepted ones: the deals. */
  readonly deals: readonly DealReview[];
  /** Sums over the deals. */
  readonly totals: { readonly w: Rational; readonly wFair: Rational };
  /** One entry per year whose trade phase was played. */
  readonly years: readonly MissedDeal[];
}

/** Lot -> "owner:shop" of a board, to tell which lots changed. */
function boardKeys(obs: Observation): string[] {
  return obs.lots.map((l) => `${l.owner ?? ""}:${l.shop ?? ""}`);
}

export class PlaySession {
  readonly players: number;
  readonly seed: number;
  /** The human's seat. */
  readonly human: number;
  /** Seat names as the replay writes them. */
  readonly seatNames: readonly string[];

  private readonly game: Game;
  private readonly agents: readonly (Agent | null)[];
  private readonly coached: CoachedOffer[] = [];
  /** `tradeStarts[y - 1]`: the human's observation when the trade phase of year y began. */
  private readonly tradeStarts: Observation[] = [];
  private lastBoard: string[] | null = null;
  private changedLots: ReadonlySet<number> = new Set<number>();
  private summaryCache: PlaySummary | null = null;

  constructor(setup: PlaySetup) {
    this.seatNames = Object.freeze(seatNamesOf(setup));
    this.players = setup.players;
    this.seed = setup.seed;
    this.human = setup.human;
    this.game = new Game({ players: setup.players, seed: setup.seed }, this.seatNames);
    this.agents = this.seatNames.map((name, seat) =>
      seat === this.human
        ? null
        : botSeat(name).create({ seat, players: this.players, rng: Rng.create(this.seed, STREAM.bot + seat) }),
    );
    this.runBots();
  }

  /** The human's pending request, or null once the game is over. */
  get request(): DecisionRequest | null {
    return this.game.request;
  }

  get finished(): boolean {
    return this.game.finished;
  }

  get result(): GameResult | null {
    return this.game.result;
  }

  /** Most parties an offer may have. */
  get maxParties(): number {
    return this.game.config.maxOfferParties;
  }

  /** Lots whose owner or tile changed since the human's previous request. */
  get changed(): ReadonlySet<number> {
    return this.changedLots;
  }

  /** Offers the human proposed or answered so far, with the coach's report. */
  get offers(): readonly CoachedOffer[] {
    return this.coached;
  }

  /** How a coached offer ended, or null while its answers are still coming. */
  outcome(offer: CoachedOffer): PublicTrade | null {
    // Offers are public: every seat's observation lists them, so this reads nothing the human may not know.
    return this.game.state.trades[offer.index] ?? null;
  }

  /**
   * Answers the human's pending request, then lets the bots play until the human is asked again or the game ends.
   * Throws `IllegalActionError` for a decision the rules forbid; the game then still waits on the same request.
   */
  submit(decision: Decision): void {
    const request = this.game.request;
    if (request === null) throw new Error("ván đã kết thúc");
    // The report comes from the observation the human decides on, before the engine applies anything.
    const obs = request.observation;
    let coached: CoachedOffer | null = null;
    const offer =
      request.kind === "respond"
        ? request.offer
        : request.kind === "trade" && decision.kind === "trade"
          ? decision.offer
          : null;
    if (offer !== null && (request.kind === "trade" || request.kind === "respond")) {
      const coach = tryCoach(obs, offer);
      if (coach.ok) {
        const proposer = request.kind === "respond" ? request.proposer : this.human;
        coached = { index: obs.trades.length, year: obs.year, round: request.round, proposer, report: coach.report };
      }
    }
    this.game.submit(decision);
    // Only offers the engine took are kept; an illegal one threw above and the game still waits on it.
    if (coached !== null) this.coached.push(coached);
    this.runBots();
  }

  private runBots(): void {
    for (let r = this.game.request; r !== null; r = this.game.request) {
      this.noteTradeStart(r);
      if (r.seat === this.human) break;
      this.game.submit(decide(this.agents[r.seat] as Agent, r));
    }
    const r = this.game.request;
    if (r !== null) {
      const board = boardKeys(r.observation);
      const before = this.lastBoard;
      this.changedLots = new Set(before === null ? [] : board.flatMap((key, i) => (key === before[i] ? [] : [i + 1])));
      this.lastBoard = board;
    }
    this.summaryCache = null;
  }

  /** The human's observation when the trade phase of `year` began, or null before it did. */
  startOfTrade(year: number): Observation | null {
    return this.tradeStarts[year - 1] ?? null;
  }

  /** Keeps the human's observation at the first trade turn of a year, before any offer of that year. */
  private noteTradeStart(r: DecisionRequest): void {
    if (r.kind !== "trade" || this.tradeStarts[r.observation.year - 1] !== undefined) return;
    this.tradeStarts[r.observation.year - 1] = r.seat === this.human ? r.observation : observe(this.game.state, this.human);
  }

  /** The replay of the finished game. */
  replay(): Replay {
    return this.game.toReplay();
  }

  /** File name to save the replay under. */
  get fileName(): string {
    return `choi-${this.players}p-seed${this.seed}-ghe${this.human}.replay.json`;
  }

  /** The summary of the finished game: every coached offer and how it ended, and the missed deal of each year. */
  summary(): PlaySummary {
    const result = this.game.result;
    if (result === null) throw new Error("ván chưa kết thúc");
    if (this.summaryCache !== null) return this.summaryCache;
    const trades = this.game.state.trades;
    const offers: DealReview[] = this.coached.map((c) => {
      const trade = trades[c.index] as PublicTrade;
      return { ...c, accepted: trade.accepted, responses: trade.responses, gap: c.report.w.sub(c.report.wFair) };
    });
    const deals = offers.filter((o) => o.accepted);
    const years = this.tradeStarts.flatMap((start) => (start === undefined ? [] : [missedDeal(start, trades)]));
    this.summaryCache = {
      result,
      replay: this.game.toReplay(),
      offers,
      deals,
      totals: {
        w: Rational.sum(deals.map((d) => d.report.w)),
        wFair: Rational.sum(deals.map((d) => d.report.wFair)),
      },
      years,
    };
    return this.summaryCache;
  }

  /** "Ghế 1 (bạn)" or "Ghế 2 (heuristic)". */
  seatText(seat: number): string {
    return `${seatLabel(seat)} (${seat === this.human ? "bạn" : (this.seatNames[seat] ?? "?")})`;
  }
}

// ----------------------------------------------------------------------------- what the human sees

/** The board of an observation as the visualizer draws it: owner and tile of every lot, index lot - 1. */
export function boardOfObservation(obs: Observation): { owner: (number | null)[]; shop: (ShopId | null)[] } {
  const owner = new Array<number | null>(LOT_COUNT).fill(null);
  const shop = new Array<ShopId | null>(LOT_COUNT).fill(null);
  for (const l of obs.lots) {
    owner[l.lot - 1] = l.owner;
    shop[l.lot - 1] = l.shop;
  }
  return { owner, shop };
}

/** Lots `seat` owns that the rules let it trade, ascending. */
export function tradableLots(obs: Observation, seat: number): number[] {
  return obs.lots.filter((l) => l.owner === seat && lotTradable(l.shop !== null)).map((l) => l.lot);
}

/** Empty lots of `seat`, ascending: where it can place tiles. */
export function emptyLots(obs: Observation, seat: number): number[] {
  return obs.lots.filter((l) => l.owner === seat && l.shop === null).map((l) => l.lot);
}

/** Tiles in the hand of `seat` by type, in spec order. */
export function handOf(obs: Observation, seat: number): { readonly shop: ShopId; readonly count: number }[] {
  const hand = obs.hands[seat] ?? {};
  return SHOP_IDS.flatMap((shop) => ((hand[shop] ?? 0) > 0 ? [{ shop, count: hand[shop] as number }] : []));
}

/** The offers of `year` in an observation, as the trade log draws them. */
export function offerEventsOf(trades: readonly PublicTrade[], year: number): OfferEvent[] {
  return trades
    .filter((t) => t.year === year)
    .map((t) => ({
      type: "offer",
      year: t.year,
      round: t.round,
      seat: t.proposer,
      transfers: t.transfers.map((x) => ({ ...x })),
      responses: t.responses.map((r) => ({ ...r })),
      accepted: t.accepted,
    }));
}
