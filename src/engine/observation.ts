/**
 * The god view of a game (`GameState`) and the observation one seat gets from it.
 *
 * `observe` is the only way a bot learns about the game. It copies the public part of the state (board, tiles in
 * every hand, bag counts, deck size, offer history, incomes) and the seat's own money. It never reads the money of
 * another seat, the order of the deck or the bag, or the building cards dealt to another seat, which is where
 * discarded cards live until they go back to the deck. Browser-safe: no Node API.
 */
import type { Phase } from "../rules/index.ts";
import { ALL_LOTS, SHOP_IDS, SHOP_TYPES, type ShopId } from "./board.ts";
import type { LotView, Observation, PublicTrade } from "./types.ts";

/** Phase of the state machine: a phase of the spec while a year runs, `setup` before year 1, `over` at the end. */
export type GamePhase = Phase | "setup" | "over";

/**
 * Full state of a game, hidden parts included. Drivers, replays and tests read it; bots never receive it.
 * Lot-indexed arrays have length LOT_COUNT + 1 and index 0 unused.
 */
export interface GameState {
  readonly players: number;
  year: number;
  phase: GamePhase;
  /** Money of every seat. Hidden: a seat sees only its own. */
  money: number[];
  /** `owner[lot]`: seat that owns the lot, or null. */
  owner: (number | null)[];
  /** `shop[lot]`: shop id of the tile on the lot, or null. */
  shop: (ShopId | null)[];
  /** `hands[seat][t]`: tiles of type index t in the seat's hand. */
  hands: number[][];
  /** Building cards left, drawn from the end. Hidden order. */
  deck: number[];
  /** Tiles left in the bag as type indexes, drawn from the end. Hidden order, public counts. */
  bag: number[];
  /** Building cards dealt this year while the seats choose which to keep. Hidden except to their owner. */
  dealt: (readonly number[] | null)[];
  /** Every offer made so far. Public. */
  trades: PublicTrade[];
  /** Income of every seat for every paid year. Public. */
  incomes: number[][];
}

/** The part of an observation that is the same for every seat. Frozen, so it can be shared between bots. */
export interface PublicView {
  readonly lots: readonly LotView[];
  readonly hands: readonly Readonly<Record<ShopId, number>>[];
  readonly bag: Readonly<Record<ShopId, number>>;
  readonly deckSize: number;
  readonly trades: readonly PublicTrade[];
  readonly incomes: readonly (readonly number[])[];
}

function countsRecord(counts: readonly number[]): Readonly<Record<ShopId, number>> {
  const out: Record<ShopId, number> = {};
  SHOP_IDS.forEach((id, i) => {
    out[id] = counts[i] ?? 0;
  });
  return Object.freeze(out);
}

/** Builds the public part of the observations of `state`. */
export function publicView(state: GameState): PublicView {
  const bagCounts = new Array<number>(SHOP_TYPES.length).fill(0);
  for (const t of state.bag) bagCounts[t] = (bagCounts[t] ?? 0) + 1;
  return Object.freeze({
    lots: Object.freeze(
      ALL_LOTS.map((lot) => Object.freeze({ lot, owner: state.owner[lot] ?? null, shop: state.shop[lot] ?? null })),
    ),
    hands: Object.freeze(state.hands.map(countsRecord)),
    bag: countsRecord(bagCounts),
    deckSize: state.deck.length,
    trades: Object.freeze(state.trades.slice()),
    incomes: Object.freeze(state.incomes.map((row) => Object.freeze(row.slice()))),
  });
}

/** What seat `seat` knows of `state`. Pass `view` to reuse the public part already built for this state. */
export function observe(state: GameState, seat: number, view: PublicView = publicView(state)): Observation {
  if (state.phase === "setup" || state.phase === "over") {
    throw new Error(`không có quan sát ở pha ${state.phase}`);
  }
  return Object.freeze({
    seat,
    players: state.players,
    year: state.year,
    phase: state.phase,
    money: state.money[seat] ?? 0,
    lots: view.lots,
    hands: view.hands,
    bag: view.bag,
    deckSize: view.deckSize,
    trades: view.trades,
    incomes: view.incomes,
  });
}
