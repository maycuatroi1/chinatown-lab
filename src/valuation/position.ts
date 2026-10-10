/**
 * The valuation of a real game state: marginal values of every lot and tile for every seat, the surplus G of a
 * transfer, delta V and W of an offer, money and projected scores from the public history, weights lambda, option
 * values from the bag, and the role prices, chain and block terms of an item between given seats.
 *
 * A `Position` is the public part of a game state, the part every seat sees: the board, every hand, the bag counts,
 * year and phase. Build one from a bot's `Observation` with `positionOf`, from the god view with `positionOfState`,
 * or by hand with `buildPosition`. Yearly values are integers (thousands a year); anything over the rest of the game
 * that can be a fraction (prices, W, probabilities, options) is a `Rational`. Browser-safe: no Node API.
 */
import { RULES } from "../rules/index.ts";
import {
  ALL_LOTS,
  LOT_COUNT,
  SHOP_IDS,
  SHOP_TYPES,
  isLot,
  neighboursOf,
  shopIndex,
  type ShopId,
} from "../engine/board.ts";
import type { GamePhase, GameState } from "../engine/observation.ts";
import type { LotTransfer, Observation, Offer, Placement, TileTransfer, Transfer } from "../engine/types.ts";
import { joinGain, remainingIncomes } from "./income.ts";
import { DEFAULT_VALUATION_PARAMS, linearRankWeights, type ValuationParams } from "./params.ts";
import { planPlacement, type Holdings, type PlacementPlan } from "./placement.ts";
import { blockTerms, chainTrade, dealPrices, type BlockTerms, type ChainTrade, type DealPrices } from "./pricing.ts";
import { completionByYear, optionValue } from "./probability.ts";
import { Rational, type RationalLike } from "./rational.ts";

// ----------------------------------------------------------------------------- position

export interface Position {
  readonly players: number;
  readonly year: number;
  readonly phase: GamePhase;
  /** `owner[lot]`: seat owning the lot, or null; index 0 unused. */
  readonly owner: readonly (number | null)[];
  /** `shopAt[lot]`: type index of the tile on the lot, or -1; index 0 unused. */
  readonly shopAt: readonly number[];
  /** `hands[seat][t]`: tiles of type index t in the seat's hand. */
  readonly hands: readonly (readonly number[])[];
  /** `bag[t]`: tiles of type index t still in the bag. */
  readonly bag: readonly number[];
}

function typeIndex(id: ShopId): number {
  const t = shopIndex(id);
  if (t < 0) throw new RangeError(`không có loại cửa hàng "${id}"`);
  return t;
}

function countsOf(record: Readonly<Record<ShopId, number>>): number[] {
  const out = new Array<number>(SHOP_TYPES.length).fill(0);
  for (const [id, n] of Object.entries(record)) out[typeIndex(id)] = n;
  return out;
}

/** The public position a bot sees. */
export function positionOf(obs: Observation): Position {
  const owner = new Array<number | null>(LOT_COUNT + 1).fill(null);
  const shopAt = new Array<number>(LOT_COUNT + 1).fill(-1);
  for (const view of obs.lots) {
    owner[view.lot] = view.owner;
    shopAt[view.lot] = view.shop === null ? -1 : typeIndex(view.shop);
  }
  return Object.freeze({
    players: obs.players,
    year: obs.year,
    phase: obs.phase,
    owner,
    shopAt,
    hands: obs.hands.map(countsOf),
    bag: countsOf(obs.bag),
  });
}

/** The public position of a god-view state; tools and tests use it, bots get `positionOf`. */
export function positionOfState(state: GameState): Position {
  const bag = new Array<number>(SHOP_TYPES.length).fill(0);
  for (const t of state.bag) bag[t] = (bag[t] ?? 0) + 1;
  return Object.freeze({
    players: state.players,
    year: state.year,
    phase: state.phase,
    owner: state.owner.slice(),
    shopAt: state.shop.map((id) => (id === null ? -1 : typeIndex(id))),
    hands: state.hands.map((h) => h.slice()),
    bag,
  });
}

export interface PositionSpec {
  readonly players: number;
  readonly year: number;
  /** Defaults to the trade phase. */
  readonly phase?: GamePhase;
  /** Lots that have an owner, with the tile on them if any. */
  readonly lots?: readonly { readonly lot: number; readonly owner: number; readonly shop?: ShopId | null }[];
  /** Tiles in hand by seat. */
  readonly hands?: readonly Readonly<Record<ShopId, number>>[];
  /** Tiles in the bag by type; defaults to every tile that is neither on the board nor in a hand. */
  readonly bag?: Readonly<Record<ShopId, number>>;
}

/** A position written by hand, for exercises and tests. Checks seats, lots and tile counts. */
export function buildPosition(spec: PositionSpec): Position {
  const { players, year } = spec;
  if (!Number.isInteger(players) || players < RULES.players.min || players > RULES.players.max) {
    throw new RangeError(`số người phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
  }
  const owner = new Array<number | null>(LOT_COUNT + 1).fill(null);
  const shopAt = new Array<number>(LOT_COUNT + 1).fill(-1);
  const used = new Array<number>(SHOP_TYPES.length).fill(0);
  for (const l of spec.lots ?? []) {
    if (!isLot(l.lot)) throw new RangeError(`lô ${l.lot} không có trên bàn`);
    if (!Number.isInteger(l.owner) || l.owner < 0 || l.owner >= players) {
      throw new RangeError(`ghế ${l.owner} không hợp lệ`);
    }
    if (owner[l.lot] !== null) throw new RangeError(`lô ${l.lot} ghi hai lần`);
    owner[l.lot] = l.owner;
    if (l.shop !== undefined && l.shop !== null) {
      const t = typeIndex(l.shop);
      shopAt[l.lot] = t;
      used[t] = (used[t] ?? 0) + 1;
    }
  }
  const hands = Array.from({ length: players }, (_, seat) => countsOf(spec.hands?.[seat] ?? {}));
  for (const h of hands) h.forEach((n, t) => (used[t] = (used[t] ?? 0) + n));
  const bag =
    spec.bag === undefined ? SHOP_TYPES.map((type, t) => type.copies - (used[t] ?? 0)) : countsOf(spec.bag);
  SHOP_TYPES.forEach((type, t) => {
    if ((used[t] ?? 0) + (bag[t] ?? 0) > type.copies || (bag[t] ?? 0) < 0) {
      throw new RangeError(`loại ${type.id} vượt ${type.copies} ô của game`);
    }
  });
  return Object.freeze({ players, year, phase: spec.phase ?? "trade", owner, shopAt, hands, bag });
}

/** The position after the lot and tile transfers of `transfers`; money is not part of a position. */
export function applyTransfers(pos: Position, transfers: readonly Transfer[]): Position {
  const owner = pos.owner.slice();
  const hands = pos.hands.map((h) => h.slice());
  for (const t of transfers) {
    if (t.kind === "lot") {
      if (owner[t.lot] !== t.from) throw new RangeError(`ghế ${t.from} không giữ lô ${t.lot}`);
      owner[t.lot] = t.to;
    } else if (t.kind === "tile") {
      const i = typeIndex(t.shop);
      const from = hands[t.from] as number[];
      if ((from[i] ?? 0) < t.count) throw new RangeError(`ghế ${t.from} không có ${t.count} ô ${t.shop}`);
      from[i] = (from[i] ?? 0) - t.count;
      const to = hands[t.to] as number[];
      to[i] = (to[i] ?? 0) + t.count;
    }
  }
  return Object.freeze({ ...pos, owner, hands });
}

/** The position after `seat` places tiles from its hand on its own empty lots, as the placement phase does. */
export function applyPlacements(pos: Position, seat: number, placements: readonly Placement[]): Position {
  const shopAt = pos.shopAt.slice();
  const hands = pos.hands.map((h) => h.slice());
  const hand = hands[seat];
  if (hand === undefined) throw new RangeError(`ghế ${seat} không hợp lệ`);
  for (const p of placements) {
    if (pos.owner[p.lot] !== seat) throw new RangeError(`ghế ${seat} không giữ lô ${p.lot}`);
    if (shopAt[p.lot] !== -1) throw new RangeError(`lô ${p.lot} đã có ô`);
    const i = typeIndex(p.shop);
    if ((hand[i] ?? 0) < 1) throw new RangeError(`ghế ${seat} không còn ô ${p.shop}`);
    hand[i] = (hand[i] ?? 0) - 1;
    shopAt[p.lot] = i;
  }
  return Object.freeze({ ...pos, shopAt, hands });
}

/** R of the position: incomes still to be paid, this year's included before its income phase. */
export function remainingOf(pos: Position): number {
  return remainingIncomes(pos.year, pos.phase);
}

// ----------------------------------------------------------------------------- incomes and marginal values

function holdingsOf(pos: Position, seat: number): Holdings {
  return { lots: ALL_LOTS.filter((lot) => pos.owner[lot] === seat), shopAt: pos.shopAt, hand: pos.hands[seat] ?? [] };
}

/** Best placement of the seat's hand on its empty lots, and the yearly income it reaches. */
export function seatPlan(pos: Position, seat: number, params: ValuationParams = DEFAULT_VALUATION_PARAMS): PlacementPlan {
  return planPlacement(holdingsOf(pos, seat), params.searchLimit);
}

/** Yearly income of the tiles the seat has on the board now. */
export function currentIncome(pos: Position, seat: number): number {
  return seatPlan(pos, seat).current;
}

/** Yearly income the seat reaches by placing its hand at best: the baseline of every marginal value. */
export function potentialIncome(pos: Position, seat: number, params: ValuationParams = DEFAULT_VALUATION_PARAMS): number {
  return seatPlan(pos, seat, params).income;
}

/** A tradable thing: a lot (with the tile on it, if any) or one shop tile from a hand. */
export type Item = { readonly kind: "lot"; readonly lot: number } | { readonly kind: "tile"; readonly shop: ShopId };

/** Whether `seat` holds `item`: owns the lot, or has at least one such tile in hand. */
export function holds(pos: Position, item: Item, seat: number): boolean {
  return item.kind === "lot"
    ? pos.owner[item.lot] === seat
    : ((pos.hands[seat] ?? [])[typeIndex(item.shop)] ?? 0) > 0;
}

function withLot(h: Holdings, lot: number): Holdings {
  const lots = [...h.lots, lot].sort((a, b) => a - b);
  return { ...h, lots };
}

function withoutLot(h: Holdings, lot: number): Holdings {
  return { ...h, lots: h.lots.filter((x) => x !== lot) };
}

function withTiles(h: Holdings, t: number, delta: number): Holdings {
  const hand = h.hand.slice();
  hand[t] = (hand[t] ?? 0) + delta;
  if ((hand[t] as number) < 0) throw new RangeError("số ô trên tay âm");
  return { ...h, hand };
}

/**
 * Change in the seat's best yearly income when it gains (`sign` 1) or gives up (`sign` -1) `count` of the item,
 * as a non-negative number for a gain and the size of the loss for a give-up.
 */
function itemDelta(
  pos: Position,
  item: Item,
  seat: number,
  sign: 1 | -1,
  count: number,
  params: ValuationParams,
): number {
  const h = holdingsOf(pos, seat);
  const base = planPlacement(h, params.searchLimit).income;
  let other: Holdings;
  if (item.kind === "lot") other = sign > 0 ? withLot(h, item.lot) : withoutLot(h, item.lot);
  else other = withTiles(h, typeIndex(item.shop), sign * count);
  const changed = planPlacement(other, params.searchLimit).income;
  return sign > 0 ? changed - base : base - changed;
}

/**
 * m_k(x): the yearly value of `item` to `seat`. For the holder, what it loses giving the item up (one tile, for a
 * tile); for anyone else, what it gains getting it. A lot carries the tile on it, so a lot that joins two of the
 * seat's shops is worth I(a + b + 1) - I(a) - I(b) when the seat has the tile for it, or when the tile is on it.
 */
export function itemValue(
  pos: Position,
  item: Item,
  seat: number,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): number {
  return holds(pos, item, seat) ? itemDelta(pos, item, seat, -1, 1, params) : itemDelta(pos, item, seat, 1, 1, params);
}

/** The gain to `seat` of receiving the item, even when it already holds one (another tile of the type). */
export function receiveValue(
  pos: Position,
  item: Item,
  seat: number,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): number {
  if (item.kind === "lot" && pos.owner[item.lot] === seat) return 0;
  return itemDelta(pos, item, seat, 1, 1, params);
}

export interface ValueTable {
  /** Every owned lot, ascending, with `values[k]` = m_k of the lot. */
  readonly lots: readonly { readonly lot: number; readonly owner: number; readonly values: readonly number[] }[];
  /** Every tile type in some hand, in spec order, with its holders and `values[k]` = m_k of one tile. */
  readonly tiles: readonly {
    readonly shop: ShopId;
    readonly holders: readonly number[];
    readonly values: readonly number[];
  }[];
}

/** Marginal values of every tradable lot and tile for every seat (step 1 of the playbook). */
export function valueTable(pos: Position, params: ValuationParams = DEFAULT_VALUATION_PARAMS): ValueTable {
  const seats = Array.from({ length: pos.players }, (_, k) => k);
  const holdings = seats.map((k) => holdingsOf(pos, k));
  const base = holdings.map((h) => planPlacement(h, params.searchLimit).income);
  const incomeOf = (h: Holdings) => planPlacement(h, params.searchLimit).income;
  const lots = ALL_LOTS.flatMap((lot) => {
    const o = pos.owner[lot];
    if (o === null || o === undefined) return [];
    const values = seats.map((k) =>
      k === o
        ? (base[k] as number) - incomeOf(withoutLot(holdings[k] as Holdings, lot))
        : incomeOf(withLot(holdings[k] as Holdings, lot)) - (base[k] as number),
    );
    return [{ lot, owner: o, values }];
  });
  const tiles = SHOP_IDS.flatMap((shop, t) => {
    const holders = seats.filter((k) => ((pos.hands[k] ?? [])[t] ?? 0) > 0);
    if (holders.length === 0) return [];
    const values = seats.map((k) =>
      holders.includes(k)
        ? (base[k] as number) - incomeOf(withTiles(holdings[k] as Holdings, t, -1))
        : incomeOf(withTiles(holdings[k] as Holdings, t, 1)) - (base[k] as number),
    );
    return [{ shop, holders, values }];
  });
  return { lots, tiles };
}

export interface TransferValue {
  /** Yearly income the giver loses. */
  readonly loss: number;
  /** Yearly income the receiver gains. */
  readonly gain: number;
  /** G = R x (gain - loss): the surplus the transfer creates over the rest of the game. */
  readonly G: number;
}

/** Values of one lot or tile transfer taken alone, against each side's best plan without it. */
export function transferValue(
  pos: Position,
  transfer: LotTransfer | TileTransfer,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): TransferValue {
  const item: Item =
    transfer.kind === "lot" ? { kind: "lot", lot: transfer.lot } : { kind: "tile", shop: transfer.shop };
  const count = transfer.kind === "lot" ? 1 : transfer.count;
  if (!holds(pos, item, transfer.from)) throw new RangeError(`ghế ${transfer.from} không giữ món này`);
  const loss = itemDelta(pos, item, transfer.from, -1, count, params);
  const gain = itemDelta(pos, item, transfer.to, 1, count, params);
  return { loss, gain, G: remainingOf(pos) * (gain - loss) };
}

export interface BestUse {
  readonly holder: number;
  /** m_o: what the holder loses. */
  readonly loss: number;
  /** `gains[k]`: m_k for every other seat; 0 for the holder. */
  readonly gains: readonly number[];
  /** The seat that gains most, lowest seat on a tie. */
  readonly seat: number;
  /** G = R x (m_k - m_o) for that seat. */
  readonly G: number;
}

/** Who would use `item` best and the surplus of moving it there (step 2 of the playbook). */
export function bestUse(
  pos: Position,
  item: Item,
  holder: number,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): BestUse {
  if (!holds(pos, item, holder)) throw new RangeError(`ghế ${holder} không giữ món này`);
  const loss = itemDelta(pos, item, holder, -1, 1, params);
  const gains = Array.from({ length: pos.players }, (_, k) =>
    k === holder ? 0 : itemDelta(pos, item, k, 1, 1, params),
  );
  let seat = -1;
  gains.forEach((g, k) => {
    if (k !== holder && (seat < 0 || g > (gains[seat] as number))) seat = k;
  });
  return { holder, loss, gains, seat, G: remainingOf(pos) * ((gains[seat] as number) - loss) };
}

// ----------------------------------------------------------------------------- offers and W

/** Change of option value of a seat between two positions; zero unless a model is given. */
export type OptionModel = (before: Position, after: Position, seat: number) => RationalLike;

export interface OfferOptions {
  readonly params?: ValuationParams;
  /** Delta O of each seat; by default the valuation counts none. */
  readonly option?: OptionModel;
}

export interface OfferValuation {
  readonly R: number;
  /** Net cash each seat receives. */
  readonly cash: readonly number[];
  /** Change of each seat's best yearly income: I1 - I0. */
  readonly incomeChange: readonly number[];
  /** Change of option value by seat. */
  readonly option: readonly Rational[];
  /** delta V_i = c_i + R (I1 - I0) + delta O_i; zero for seats outside the offer. */
  readonly deltas: readonly Rational[];
  /** Sum of the non-cash parts: the surplus G the offer creates. */
  readonly surplus: Rational;
}

/** delta V of every seat for `offer` (money, lots and tiles change hands together). */
export function valueOffer(pos: Position, offer: Offer, options: OfferOptions = {}): OfferValuation {
  const params = options.params ?? DEFAULT_VALUATION_PARAMS;
  const R = remainingOf(pos);
  const after = applyTransfers(pos, offer.transfers);
  const cash = new Array<number>(pos.players).fill(0);
  const parties = new Set<number>();
  for (const t of offer.transfers) {
    parties.add(t.from);
    parties.add(t.to);
    if (t.kind === "money") {
      cash[t.from] = (cash[t.from] ?? 0) - t.amount;
      cash[t.to] = (cash[t.to] ?? 0) + t.amount;
    }
  }
  const incomeChange = new Array<number>(pos.players).fill(0);
  const option = new Array<Rational>(pos.players).fill(Rational.ZERO);
  for (const k of parties) {
    incomeChange[k] = potentialIncome(after, k, params) - potentialIncome(pos, k, params);
    if (options.option !== undefined) option[k] = Rational.of(options.option(pos, after, k));
  }
  const nonCash = incomeChange.map((d, k) => Rational.of(R * d).add(option[k] as Rational));
  const deltas = nonCash.map((v, k) => v.add(cash[k] as number));
  return { R, cash, incomeChange, option, deltas, surplus: Rational.sum(nonCash) };
}

/** W_i = delta V_i - sum over k != i of lambda_k delta V_k (Lean `W_la_trung_binh_khoang_cach`). */
export function relativeValue(
  deltas: readonly RationalLike[],
  seat: number,
  weights: readonly RationalLike[],
): Rational {
  let w = Rational.of(deltas[seat] ?? 0);
  deltas.forEach((d, k) => {
    if (k !== seat) w = w.sub(Rational.of(weights[k] ?? 0).mul(d));
  });
  return w;
}

/** W of `offer` for `seat` with weights `weights[k]` on the other seats. */
export function offerW(
  pos: Position,
  offer: Offer,
  seat: number,
  weights: readonly RationalLike[],
  options: OfferOptions = {},
): Rational {
  return relativeValue(valueOffer(pos, offer, options).deltas, seat, weights);
}

/** lambda_k = 1 / (N - 1) on every other seat (Lean `trong_so_deu`), 0 on `seat`. */
export function uniformWeights(players: number, seat: number): Rational[] {
  return Array.from({ length: players }, (_, k) => (k === seat ? Rational.ZERO : Rational.fraction(1, players - 1)));
}

/**
 * Weights by rank of projected score among the other seats, leader first; seats tied on score share the mean of
 * their ranks' weights. `byRank` defaults to `params.rankWeights` for the number of opponents, else linear.
 */
export function rankWeights(
  scores: readonly number[],
  seat: number,
  byRank?: readonly RationalLike[],
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): Rational[] {
  const others = scores.map((_, k) => k).filter((k) => k !== seat);
  const table = (byRank ?? params.rankWeights[others.length] ?? linearRankWeights(others.length)).map((w) =>
    Rational.of(w),
  );
  if (table.length !== others.length) {
    throw new RangeError(`cần ${others.length} trọng số theo hạng, nhận ${table.length}`);
  }
  const order = [...others].sort((a, b) => (scores[b] as number) - (scores[a] as number) || a - b);
  const out = new Array<Rational>(scores.length).fill(Rational.ZERO);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && scores[order[j + 1] as number] === scores[order[i] as number]) j++;
    const share = Rational.sum(table.slice(i, j + 1)).div(j - i + 1);
    for (let k = i; k <= j; k++) out[order[k] as number] = share;
    i = j + 1;
  }
  return out;
}

/**
 * Money of every seat from public information: starting money, every income paid, every accepted trade. Exact,
 * because the engine shows every offer and its money; the seat's own entry equals `obs.money`.
 */
export function publicMoney(obs: Observation): number[] {
  const money = new Array<number>(obs.players).fill(RULES.startingMoney);
  for (const row of obs.incomes) row.forEach((amount, k) => (money[k] = (money[k] ?? 0) + amount));
  for (const trade of obs.trades) {
    if (!trade.accepted) continue;
    for (const t of trade.transfers) {
      if (t.kind !== "money") continue;
      money[t.from] = (money[t.from] ?? 0) - t.amount;
      money[t.to] = (money[t.to] ?? 0) + t.amount;
    }
  }
  return money;
}

/** S_k = money + R x current yearly income, the score each seat is heading for if nothing changes. */
export function projectedScores(obs: Observation, pos: Position = positionOf(obs)): number[] {
  const money = publicMoney(obs);
  const R = remainingOf(pos);
  return money.map((m, k) => m + R * currentIncome(pos, k));
}

// ----------------------------------------------------------------------------- options

/** Pr[T <= s] for every later year: the chance the seat's own draws bring `need` more tiles of `shop`. */
export function completionOdds(pos: Position, shop: ShopId, need = 1, throughYear?: number): Map<number, Rational> {
  const bag = pos.bag.reduce((a, n) => a + n, 0);
  return completionByYear({
    bag,
    inBag: pos.bag[typeIndex(shop)] ?? 0,
    need,
    players: pos.players,
    year: pos.year,
    ...(throughYear === undefined ? {} : { throughYear }),
  });
}

/** Sizes of the seat's distinct shops of type `t` next to `lot`. */
function adjacentClusters(pos: Position, seat: number, lot: number, t: number): number[] {
  const seen = new Set<number>();
  const sizes: number[] = [];
  for (const start of neighboursOf(lot)) {
    if (seen.has(start) || pos.owner[start] !== seat || pos.shopAt[start] !== t) continue;
    let size = 0;
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const x = stack.pop() as number;
      size++;
      for (const n of neighboursOf(x)) {
        if (n !== lot && !seen.has(n) && pos.owner[n] === seat && pos.shopAt[n] === t) {
          seen.add(n);
          stack.push(n);
        }
      }
    }
    sizes.push(size);
  }
  return sizes;
}

/** Yearly income one tile of `shop` adds on the empty `lot` for `seat`, joining its adjacent shops of that type. */
export function placementGain(pos: Position, seat: number, lot: number, shop: ShopId): number {
  if (pos.shopAt[lot] !== -1) throw new RangeError(`lô ${lot} đã có ô`);
  const t = typeIndex(shop);
  return joinGain(adjacentClusters(pos, seat, lot, t), SHOP_TYPES[t]?.size as number);
}

export interface LotOption {
  readonly lot: number;
  readonly shop: ShopId;
  /** Yearly income the tile adds once placed. */
  readonly delta: number;
  /** Pr[T <= s] by year. */
  readonly byYear: ReadonlyMap<number, Rational>;
  /** O = delta x sum over s of Pr[T <= s]. */
  readonly value: Rational;
}

/**
 * Option of keeping `lot` empty for a tile of `shop` the seat may draw in a later year. Only later draws count:
 * a tile already in hand can be placed now, which `placeNowValue` prices. `throughYear` stops counting draws after
 * that year, as in the golden case that counts year 5 only.
 */
export function lotOption(pos: Position, seat: number, lot: number, shop: ShopId, throughYear?: number): LotOption {
  const delta = placementGain(pos, seat, lot, shop);
  const byYear = completionOdds(pos, shop, 1, throughYear);
  return { lot, shop, delta, byYear, value: optionValue(delta, byYear) };
}

/** R x the yearly income a tile of `shop` placed on `lot` now adds: what placing now is worth. */
export function placeNowValue(pos: Position, seat: number, lot: number, shop: ShopId): number {
  return remainingOf(pos) * placementGain(pos, seat, lot, shop);
}

// ----------------------------------------------------------------------------- prices between given seats

/** R x what `from` loses giving up `item`, and R x what a given seat gains receiving it. */
function priced(pos: Position, item: Item, from: number, params: ValuationParams) {
  if (!holds(pos, item, from)) throw new RangeError(`ghế ${from} không giữ món này`);
  const R = remainingOf(pos);
  return {
    loss: R * itemDelta(pos, item, from, -1, 1, params),
    gainTo: (seat: number) => R * itemDelta(pos, item, seat, 1, 1, params),
  };
}

export interface DealLambdas {
  /** Weight the buyer puts on the seller. */
  readonly buyer: RationalLike;
  /** Weight the seller puts on the buyer. */
  readonly seller: RationalLike;
}

/** Ceiling, floor, fair price and openings for `seller` selling `item` to `buyer` (step 3 of the playbook). */
export function dealPricesOf(
  pos: Position,
  item: Item,
  seller: number,
  buyer: number,
  lambdas: DealLambdas,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): DealPrices {
  const p = priced(pos, item, seller, params);
  return dealPrices({
    a: p.gainTo(buyer),
    l: p.loss,
    lambdaBuyer: lambdas.buyer,
    lambdaSeller: lambdas.seller,
    openingFraction: params.openingFraction,
  });
}

/** The chain `holder` (B) -> `middle` (A) -> `last` (C) of `item`, one lambda for all three. */
export function chainOf(
  pos: Position,
  item: Item,
  holder: number,
  middle: number,
  last: number,
  lambda: RationalLike,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): ChainTrade {
  const p = priced(pos, item, holder, params);
  return chainTrade(p.loss, p.gainTo(last), p.gainTo(middle), lambda);
}

/** Terms for `me` blocking `holder` selling `item` to `buyer` (step 5 of the playbook). */
export function blockOf(
  pos: Position,
  item: Item,
  holder: number,
  buyer: number,
  me: number,
  lambda: RationalLike,
  params: ValuationParams = DEFAULT_VALUATION_PARAMS,
): BlockTerms {
  const p = priced(pos, item, holder, params);
  return blockTerms(p.gainTo(me), p.gainTo(buyer), p.loss, lambda);
}
