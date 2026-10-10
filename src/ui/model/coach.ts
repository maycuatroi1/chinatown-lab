/**
 * The coach of the play mode. For an offer the human seat proposes or answers it gives the marginal value of every
 * lot and tile in it (what the giver loses and the receiver gains each year), the surplus G, delta V and W of every
 * party, the floor, ceiling and fair price, and a grade of the human's W: tốt when it reaches the W of the fair
 * split, ổn when it is positive but below, thiệt when it is not positive. After the game it finds, for each year, the
 * deal of largest G between the human and one other seat that did not happen.
 *
 * Every number comes from the valuation module (src/valuation): `valueOffer` and `relativeValue` for delta V and W,
 * `transferValue` for marginal values and G of one transfer, `dealPrices`, `priceZone` and `payerW` for a deal of two
 * parties, `chainOf` for a chain of three, `coalitionW` for any other offer of three, `dealPricesOf` and
 * `opportunityScore` for the missed deals. Nothing here recomputes a value.
 *
 * The coach reads only an `Observation` of the human seat, so it knows what the human may know: the board, every
 * hand, the offers so far and the human's own money, never the money of the other seats. Weights are uniform,
 * lambda = 1/(N - 1) (Lean `trong_so_deu`), and option values are not counted (delta O = 0), as in the drills.
 * Pure: no DOM, so Vitest covers it.
 */
import { lotTradable, moneyPaidBy, partiesOf } from "../../engine/game.ts";
import { SHOP_IDS } from "../../engine/board.ts";
import type { LotTransfer, Observation, Offer, PublicTrade, TileTransfer } from "../../engine/types.ts";
import { RULES } from "../../rules/index.ts";
import {
  DEFAULT_VALUATION_PARAMS,
  Rational,
  chainOf,
  coalitionW,
  dealPrices,
  dealPricesOf,
  openingFor,
  opportunityScore,
  payerW,
  positionOf,
  priceZone,
  relativeValue,
  remainingOf,
  transferValue,
  uniformWeights,
  valueOffer,
  type ChainTrade,
  type DealPrices,
  type Item,
  type Role,
} from "../../valuation/index.ts";
import { seatLabel } from "./labels.ts";

// ----------------------------------------------------------------------------- grades

/** tốt, ổn, thiệt. */
export type Grade = "good" | "fair" | "bad";

export const GRADE_LABELS: Readonly<Record<Grade, string>> = Object.freeze({ good: "tốt", fair: "ổn", bad: "thiệt" });

/** The grade of W against the W of the fair split. */
export function gradeOf(w: Rational, wFair: Rational): Grade {
  if (w.sign() <= 0) return "bad";
  return w.ge(wFair) ? "good" : "fair";
}

/** The weight lambda the coach puts on every other seat: 1/(N - 1). */
export function coachLambda(players: number): Rational {
  return Rational.fraction(1, players - 1);
}

// ----------------------------------------------------------------------------- reports

/** A lot or a tile changing hands; the non-money part of an offer. */
export type GoodsTransfer = LotTransfer | TileTransfer;

export interface ItemValue {
  readonly transfer: GoodsTransfer;
  /** m of the giver: the yearly income it loses giving the item up. */
  readonly loss: number;
  /** m of the receiver: the yearly income it gains. */
  readonly gain: number;
  /** G of this transfer alone: R x (gain - loss). */
  readonly G: number;
}

export interface PartyValue {
  readonly seat: number;
  /** Net cash the seat receives. */
  readonly cash: number;
  /** Change of the seat's best yearly income, I1 - I0. */
  readonly incomeChange: number;
  /** delta V = cash + R x (I1 - I0). */
  readonly delta: Rational;
  /** W of the seat with uniform weights. */
  readonly w: Rational;
}

export type CoachTerms =
  | {
      /** Two parties: a sale at a price, whatever goes each way besides money. */
      readonly kind: "pair";
      readonly partner: number;
      /** The human's side: the buyer pays at the fair price, the seller is paid. */
      readonly role: Role;
      readonly buyer: number;
      readonly seller: number;
      /** a: the buyer's non-cash gain, l: the seller's non-cash loss; ceiling, floor, fair price and openings. */
      readonly prices: DealPrices;
      /** Net money the buyer pays the seller in the offer; negative when the seller pays. */
      readonly price: number;
      /** Where the human opens in its role. */
      readonly opening: Rational;
    }
  | {
      /** Three parties, one item from the holder B to the last buyer C, money between B and A and between A and C. */
      readonly kind: "chain";
      readonly holder: number;
      readonly middle: number;
      readonly last: number;
      readonly item: Item;
      readonly chain: ChainTrade;
      /** Net money A pays B, and C pays A, in the offer. */
      readonly p1: number;
      readonly p2: number;
    }
  | { readonly kind: "other" };

export interface CoachReport {
  /** The human seat. */
  readonly seat: number;
  readonly players: number;
  readonly year: number;
  /** Incomes still to be paid. */
  readonly R: number;
  readonly lambda: Rational;
  readonly offer: Offer;
  /** Seats of the offer, ascending. */
  readonly parties: readonly number[];
  readonly items: readonly ItemValue[];
  /** One entry per party, in `parties` order. */
  readonly values: readonly PartyValue[];
  /** G of the offer: the sum of the non-cash parts of delta V. */
  readonly G: Rational;
  /** W of the human seat. */
  readonly w: Rational;
  /**
   * W of the human at the fair split: at the fair price of a deal of two, at the equal prices of a chain, else a
   * third of the total W of the three parties.
   */
  readonly wFair: Rational;
  readonly grade: Grade;
  readonly terms: CoachTerms;
  /** The human holds the money it gives. */
  readonly canPay: boolean;
}

/** An offer the coach cannot value: the human is not a party, or a giver does not hold what it gives. */
export class CoachError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CoachError";
  }
}

function isGoods(t: Offer["transfers"][number]): t is GoodsTransfer {
  return t.kind !== "money";
}

interface ChainShape {
  readonly holder: number;
  readonly middle: number;
  readonly last: number;
  readonly item: Item;
  readonly p1: number;
  readonly p2: number;
}

/** The chain B -> A -> C an offer of three parties makes, or null when it is not one. */
function chainShape(offer: Offer, parties: readonly number[]): ChainShape | null {
  const goods = offer.transfers.filter(isGoods);
  const g = goods[0];
  if (parties.length !== 3 || goods.length !== 1 || g === undefined) return null;
  if (g.kind === "tile" && g.count !== 1) return null;
  const holder = g.from;
  const last = g.to;
  const middle = parties.find((k) => k !== holder && k !== last) as number;
  let p1 = 0;
  let p2 = 0;
  for (const t of offer.transfers) {
    if (t.kind !== "money") continue;
    if (t.from === middle && t.to === holder) p1 += t.amount;
    else if (t.from === holder && t.to === middle) p1 -= t.amount;
    else if (t.from === last && t.to === middle) p2 += t.amount;
    else if (t.from === middle && t.to === last) p2 -= t.amount;
    else return null;
  }
  const item: Item = g.kind === "lot" ? { kind: "lot", lot: g.lot } : { kind: "tile", shop: g.shop };
  return { holder, middle, last, item, p1, p2 };
}

/**
 * The coach's report on `offer` from `obs`, the observation of the human seat (`obs.seat`). Throws `CoachError`
 * when the human is not a party or a giver does not hold what it gives.
 */
export function coachOffer(obs: Observation, offer: Offer): CoachReport {
  const seat = obs.seat;
  if (offer.transfers.length === 0) throw new CoachError("offer chưa có món nào");
  const parties = partiesOf(offer);
  if (!parties.includes(seat)) throw new CoachError(`${seatLabel(seat)} không phải một bên của offer`);
  const pos = positionOf(obs);
  const R = remainingOf(pos);
  const lambda = coachLambda(obs.players);
  let valued;
  let items: ItemValue[];
  try {
    valued = valueOffer(pos, offer);
    items = offer.transfers.filter(isGoods).map((transfer) => ({ transfer, ...transferValue(pos, transfer) }));
  } catch (error) {
    throw new CoachError((error as Error).message);
  }
  const values: PartyValue[] = parties.map((k) => ({
    seat: k,
    cash: valued.cash[k] as number,
    incomeChange: valued.incomeChange[k] as number,
    delta: valued.deltas[k] as Rational,
    w: relativeValue(valued.deltas, k, uniformWeights(obs.players, k)),
  }));
  const w = values.find((v) => v.seat === seat)?.w as Rational;
  const nonCash = (k: number) => (valued.deltas[k] as Rational).sub(valued.cash[k] as number);

  let terms: CoachTerms = { kind: "other" };
  let wFair = coalitionW(obs.players, parties.length, valued.surplus).div(parties.length);
  if (parties.length === 2) {
    const partner = parties.find((k) => k !== seat) as number;
    const A = nonCash(seat);
    const B = nonCash(partner);
    // p is the money the human pays the partner; the zone and W of the payer from Lean `Wi`, `chia_doi_bang_nhau`.
    const zone = priceZone(A, B, lambda, lambda);
    wFair = payerW(A, B, lambda, zone.pStar);
    // The side that only receives goods buys, the side that only gives them sells; otherwise whoever pays at p*.
    const goods = offer.transfers.filter(isGoods);
    const gets = goods.some((t) => t.to === seat);
    const gives = goods.some((t) => t.from === seat);
    const role: Role = gets !== gives ? (gets ? "buyer" : "seller") : zone.pStar.sign() >= 0 ? "buyer" : "seller";
    const buyer = role === "buyer" ? seat : partner;
    const seller = role === "buyer" ? partner : seat;
    const prices = dealPrices({
      a: nonCash(buyer),
      l: nonCash(seller).neg(),
      lambdaBuyer: lambda,
      lambdaSeller: lambda,
      openingFraction: DEFAULT_VALUATION_PARAMS.openingFraction,
    });
    terms = {
      kind: "pair",
      partner,
      role,
      buyer,
      seller,
      prices,
      price: -(valued.cash[buyer] as number),
      opening: openingFor(prices, role),
    };
  } else {
    const shape = chainShape(offer, parties);
    if (shape !== null) {
      let chain: ChainTrade;
      try {
        chain = chainOf(pos, shape.item, shape.holder, shape.middle, shape.last, lambda);
      } catch (error) {
        throw new CoachError((error as Error).message);
      }
      wFair =
        seat === shape.middle
          ? chain.wA(chain.p1Equal, chain.p2Equal)
          : seat === shape.holder
            ? chain.wB(chain.p1Equal)
            : chain.wC(chain.p2Equal);
      terms = { kind: "chain", ...shape, chain };
    }
  }

  return {
    seat,
    players: obs.players,
    year: obs.year,
    R,
    lambda,
    offer,
    parties,
    items,
    values,
    G: valued.surplus,
    w,
    wFair,
    grade: gradeOf(w, wFair),
    terms,
    canPay: moneyPaidBy(offer, seat) <= obs.money,
  };
}

export type CoachResult =
  | { readonly ok: true; readonly report: CoachReport }
  | { readonly ok: false; readonly message: string };

/** `coachOffer`, with the reason instead of an exception when the coach cannot value the offer. */
export function tryCoach(obs: Observation, offer: Offer): CoachResult {
  try {
    return { ok: true, report: coachOffer(obs, offer) };
  } catch (error) {
    if (error instanceof CoachError) return { ok: false, message: error.message };
    throw error;
  }
}

// ----------------------------------------------------------------------------- missed deals

export interface Opportunity {
  readonly year: number;
  /** The item moving from the seller (`from`) to the buyer (`to`); one of them is the human. */
  readonly transfer: GoodsTransfer;
  readonly loss: number;
  readonly gain: number;
  /** G = R x (gain - loss), positive. */
  readonly G: number;
  /** The human's side. */
  readonly role: Role;
  /** Ceiling, floor, fair price and openings of the sale, lambda = 1/(N - 1) on both sides. */
  readonly prices: DealPrices;
  /** W of the human at the fair price: (1 - lambda) G / 2. */
  readonly wFair: Rational;
}

const TRADABLE = new Set(RULES.tradeRules.tradable);

function itemOf(t: GoodsTransfer): Item {
  return t.kind === "lot" ? { kind: "lot", lot: t.lot } : { kind: "tile", shop: t.shop };
}

/**
 * Every deal of one lot or one tile between the human (`obs.seat`) and one other seat that creates value (G > 0),
 * as the human sees the position: largest G first, then lots before tiles, by lot number and shop order.
 */
export function opportunitiesOf(obs: Observation): Opportunity[] {
  const seat = obs.seat;
  const pos = positionOf(obs);
  const lambda = coachLambda(obs.players);
  const others = Array.from({ length: obs.players }, (_, k) => k).filter((k) => k !== seat);
  const moves: GoodsTransfer[] = [];
  for (const view of obs.lots) {
    if (view.owner === null || !lotTradable(view.shop !== null)) continue;
    if (view.owner === seat) for (const k of others) moves.push({ kind: "lot", lot: view.lot, from: seat, to: k });
    else moves.push({ kind: "lot", lot: view.lot, from: view.owner, to: seat });
  }
  if (TRADABLE.has("shop_tile_in_hand")) {
    for (const shop of SHOP_IDS) {
      const has = (k: number) => (obs.hands[k]?.[shop] ?? 0) > 0;
      if (has(seat)) for (const k of others) moves.push({ kind: "tile", shop, count: 1, from: seat, to: k });
      for (const k of others) if (has(k)) moves.push({ kind: "tile", shop, count: 1, from: k, to: seat });
    }
  }
  const out: Opportunity[] = [];
  for (const transfer of moves) {
    const value = transferValue(pos, transfer);
    if (value.G <= 0) continue;
    const prices = dealPricesOf(pos, itemOf(transfer), transfer.from, transfer.to, { buyer: lambda, seller: lambda });
    out.push({
      year: obs.year,
      transfer,
      ...value,
      role: transfer.to === seat ? "buyer" : "seller",
      prices,
      wFair: opportunityScore(value.G, lambda),
    });
  }
  // Stable sort: equal G keeps the order the moves were listed in.
  return out.sort((x, y) => y.G - x.G);
}

/** Whether `trade` moves the item of `transfer` from the same giver to the same receiver. */
export function tradeMoves(trade: PublicTrade, transfer: GoodsTransfer): boolean {
  return trade.transfers.some(
    (t) =>
      t.kind === transfer.kind &&
      t.from === transfer.from &&
      t.to === transfer.to &&
      (t.kind === "lot" ? t.lot === (transfer as LotTransfer).lot : t.shop === (transfer as TileTransfer).shop),
  );
}

export interface MissedDeal {
  readonly year: number;
  /** Deals of positive G at the start of the year's trade phase. */
  readonly found: number;
  /** The one of largest G that no accepted offer of the year made, or null when every one was made. */
  readonly missed: Opportunity | null;
  /** Some offer of the year tried it and was turned down. */
  readonly tried: boolean;
}

/**
 * The missed deal of a year: from `start`, the human's observation when the year's trade phase began, the deal of
 * largest G that none of `trades` (the offers of that year) carried out.
 */
export function missedDeal(start: Observation, trades: readonly PublicTrade[]): MissedDeal {
  const year = start.year;
  const ofYear = trades.filter((t) => t.year === year);
  const found = opportunitiesOf(start);
  const missed = found.find((o) => !ofYear.some((t) => t.accepted && tradeMoves(t, o.transfer))) ?? null;
  const tried = missed !== null && ofYear.some((t) => !t.accepted && tradeMoves(t, missed.transfer));
  return { year, found: found.length, missed, tried };
}
