/**
 * Types shared by the engine, the bots and the replay: offers, decisions, decision requests and the observation a
 * bot receives. Browser-safe: no Node API.
 */
import type { Phase } from "../rules/index.ts";
import type { ShopId } from "./board.ts";

export type { ShopId } from "./board.ts";

// ----------------------------------------------------------------------------- trades

/** A building lot, empty or holding a shop tile, changes owner. The tile on it stays where it is. */
export interface LotTransfer {
  readonly kind: "lot";
  readonly lot: number;
  readonly from: number;
  readonly to: number;
}

/** Shop tiles in hand change hands. */
export interface TileTransfer {
  readonly kind: "tile";
  readonly shop: ShopId;
  readonly count: number;
  readonly from: number;
  readonly to: number;
}

/** Money changes hands; the amount is a positive multiple of the smallest bill. */
export interface MoneyTransfer {
  readonly kind: "money";
  readonly amount: number;
  readonly from: number;
  readonly to: number;
}

export type Transfer = LotTransfer | TileTransfer | MoneyTransfer;

/**
 * An all-or-nothing deal: every transfer happens when every party accepts, none otherwise. The parties are the
 * seats named in `from` and `to`; there are two or three of them and the proposer is one. Each party must hold
 * what it gives when the deal is made.
 */
export interface Offer {
  readonly transfers: readonly Transfer[];
}

export interface Placement {
  readonly lot: number;
  readonly shop: ShopId;
}

/** An offer as everyone at the table saw it: who proposed it, who answered what, and whether it went through. */
export interface PublicTrade {
  readonly year: number;
  readonly round: number;
  readonly proposer: number;
  readonly transfers: readonly Transfer[];
  readonly responses: readonly { readonly seat: number; readonly accept: boolean }[];
  readonly accepted: boolean;
}

// ----------------------------------------------------------------------------- observation

/** What one lot looks like from the table: its owner, if any, and the shop tile on it, if any. */
export interface LotView {
  readonly lot: number;
  readonly owner: number | null;
  readonly shop: ShopId | null;
}

/**
 * Everything a player at the table knows, and nothing more. The money of the other players and the building cards
 * anyone discarded are hidden, so they are not here; a bot that wants them estimates them from the public
 * history (`trades`, `incomes`).
 */
export interface Observation {
  /** The seat this observation is for. */
  readonly seat: number;
  readonly players: number;
  /** Year 1..years.count. */
  readonly year: number;
  readonly phase: Phase;
  /** Money of this seat. */
  readonly money: number;
  /** Every lot, index `lot - 1`. */
  readonly lots: readonly LotView[];
  /** Shop tiles in hand of every seat, by shop id; drawn tiles are shown face up. */
  readonly hands: readonly Readonly<Record<ShopId, number>>[];
  /** Tiles still in the bag, by shop id: every tile minus those drawn, which were all revealed. */
  readonly bag: Readonly<Record<ShopId, number>>;
  /** Building cards left in the deck. */
  readonly deckSize: number;
  /** Every offer made in this game so far, in order. */
  readonly trades: readonly PublicTrade[];
  /** `incomes[y - 1][k]`: income seat k earned in year y, for the years already paid. */
  readonly incomes: readonly (readonly number[])[];
}

// ----------------------------------------------------------------------------- decisions

/** Choose which building cards to keep; the rest go back to the deck. */
export interface KeepRequest {
  readonly kind: "keep";
  readonly seat: number;
  /** Building cards dealt to this seat this year. */
  readonly dealt: readonly number[];
  /** How many of them to keep (Table 1). */
  readonly keep: number;
  readonly observation: Observation;
}

/** Propose an offer or pass, on this seat's turn of the trade phase. */
export interface TradeRequest {
  readonly kind: "trade";
  readonly seat: number;
  /** Round of the trade phase, from 1. */
  readonly round: number;
  readonly maxRounds: number;
  /** Most parties an offer may have. */
  readonly maxParties: number;
  readonly observation: Observation;
}

/** Accept or reject an offer this seat is a party of. */
export interface RespondRequest {
  readonly kind: "respond";
  readonly seat: number;
  readonly proposer: number;
  readonly round: number;
  readonly offer: Offer;
  readonly observation: Observation;
}

/** Place shop tiles from hand on own empty lots. */
export interface PlaceRequest {
  readonly kind: "place";
  readonly seat: number;
  /** True in the last year, after which unplaced tiles are worth nothing. */
  readonly lastYear: boolean;
  readonly observation: Observation;
}

export type DecisionRequest = KeepRequest | TradeRequest | RespondRequest | PlaceRequest;

export type Decision =
  | { readonly kind: "keep"; readonly lots: readonly number[] }
  | { readonly kind: "trade"; readonly offer: Offer | null }
  | { readonly kind: "respond"; readonly accept: boolean }
  | { readonly kind: "place"; readonly placements: readonly Placement[] };

// ----------------------------------------------------------------------------- results

export interface GameResult {
  /** Money at the end of the game, by seat. */
  readonly money: readonly number[];
  /** Shop tiles on lots the seat owns at the end; breaks ties. */
  readonly tilesOnBoard: readonly number[];
  /** Final score: money plus the end-of-game value of unplaced tiles and empty lots (both 0 by the spec). */
  readonly score: readonly number[];
  /** Place of each seat, 1 for the winner; tied seats share a place. */
  readonly rank: readonly number[];
  /** Seats in first place, ascending; more than one only when score and tiles on board both tie. */
  readonly winners: readonly number[];
}
