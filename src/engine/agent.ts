/**
 * Players of a game and the synchronous driver that runs a game between them. Browser-safe: no Node API.
 *
 * An agent answers decision requests; each request carries the seat's `Observation` and nothing else about the
 * game. The driver never passes the god-view `Game.state` to an agent.
 */
import { Game, type GameConfig } from "./game.ts";
import { Rng, STREAM } from "./rng.ts";
import type {
  Decision,
  DecisionRequest,
  GameResult,
  KeepRequest,
  Offer,
  Placement,
  PlaceRequest,
  RespondRequest,
  TradeRequest,
} from "./types.ts";
import type { Replay } from "../replay/schema.ts";

export interface Agent {
  /** Building cards to keep: exactly `request.keep` of `request.dealt`. */
  keep(request: KeepRequest): readonly number[];
  /** An offer this seat is a party of, or null to pass. */
  trade(request: TradeRequest): Offer | null;
  /** True to accept `request.offer`. Accepting an offer the seat cannot pay is an illegal decision. */
  respond(request: RespondRequest): boolean;
  /** Tiles from hand to place on own empty lots. */
  place(request: PlaceRequest): readonly Placement[];
}

export interface AgentContext {
  readonly seat: number;
  readonly players: number;
  /** The seat's own random stream, derived from the game seed. */
  readonly rng: Rng;
}

export type AgentFactory = (context: AgentContext) => Agent;

/** A player of a game: a name written into the replay and a factory for the agent. */
export interface SeatSpec {
  readonly name: string;
  readonly create: AgentFactory;
}

/** Asks `agent` to answer `request`. */
export function decide(agent: Agent, request: DecisionRequest): Decision {
  switch (request.kind) {
    case "keep":
      return { kind: "keep", lots: agent.keep(request) };
    case "trade":
      return { kind: "trade", offer: agent.trade(request) };
    case "respond":
      return { kind: "respond", accept: agent.respond(request) };
    case "place":
      return { kind: "place", placements: agent.place(request) };
  }
}

export interface GameRun {
  readonly game: Game;
  readonly result: GameResult;
  readonly replay: Replay;
}

/**
 * Plays one game to the end. Seat k gets the agent `seats[k].create` makes, with its own random stream of the
 * game seed. An illegal decision throws `IllegalActionError`.
 */
export function runGame(config: GameConfig, seats: readonly SeatSpec[]): GameRun {
  const game = new Game(config, seats.map((s) => s.name));
  const agents = seats.map((s, seat) =>
    s.create({ seat, players: game.config.players, rng: Rng.create(game.config.seed, STREAM.bot + seat) }),
  );
  for (let request = game.request; request !== null; request = game.request) {
    game.submit(decide(agents[request.seat] as Agent, request));
  }
  return { game, result: game.result as GameResult, replay: game.toReplay() };
}
