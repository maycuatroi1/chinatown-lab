/**
 * Price formulas of research/chien-thuat-thuong-luong.md, exact.
 *
 * Proved in Lean (research/2026-10-07-cong-thuc-thuong-vu/Chinatown.lean): the two-party zone p_min, p_max, p*
 * (`Wi_pos_iff`, `Wj_pos_iff`, `chia_doi_bang_nhau`, `be_rong_vung_gia`) and so the ceiling, floor and fair price
 * by role. Checked with sympy only: the multi-step chain B -> A -> C, the coalition total and the block price.
 * Heuristic, hence a parameter: the opening fraction (1/4 of the way from their limit to the fair price).
 *
 * Every argument is a value over the rest of the game (a yearly value times R), in thousands. Browser-safe.
 */
import { Rational, type RationalLike } from "./rational.ts";

const r = Rational.of;

// ----------------------------------------------------------------------------- two parties

export interface PriceZone {
  /** Lowest price the partner accepts: (lambda_j A - B) / (1 + lambda_j). */
  readonly pMin: Rational;
  /** Highest price you pay: (A - lambda_i B) / (1 + lambda_i). */
  readonly pMax: Rational;
  /** Price at which both gain the same W: (A - B) / 2. */
  readonly pStar: Rational;
  /** pMax - pMin; (1 - lambda)(A + B)/(1 + lambda) when both use one lambda. */
  readonly width: Rational;
}

/**
 * You pay p to partner j. `A` and `B` are the non-cash value of the deal to you and to j; `lambdaYou` is the
 * weight you put on j, `lambdaPartner` the weight j puts on you.
 */
export function priceZone(
  A: RationalLike,
  B: RationalLike,
  lambdaYou: RationalLike,
  lambdaPartner: RationalLike = lambdaYou,
): PriceZone {
  const a = r(A);
  const b = r(B);
  const li = r(lambdaYou);
  const lj = r(lambdaPartner);
  const pMax = a.sub(li.mul(b)).div(li.add(1));
  const pMin = lj.mul(a).sub(b).div(lj.add(1));
  return { pMin, pMax, pStar: a.sub(b).div(2), width: pMax.sub(pMin) };
}

/** W of the payer at price p: (A - p) - lambda (B + p) (Lean `Wi`). */
export function payerW(A: RationalLike, B: RationalLike, lambda: RationalLike, p: RationalLike): Rational {
  return r(A).sub(p).sub(r(lambda).mul(r(B).add(p)));
}

/** W of the payee at price p: (B + p) - lambda (A - p) (Lean `Wj`). */
export function payeeW(A: RationalLike, B: RationalLike, lambda: RationalLike, p: RationalLike): Rational {
  return r(B).add(p).sub(r(lambda).mul(r(A).sub(p)));
}

export type Role = "buyer" | "seller";

export interface DealPrices {
  /** Buyer's gain a over the rest of the game. */
  readonly a: Rational;
  /** Seller's loss l over the rest of the game. */
  readonly l: Rational;
  /** Most the buyer pays: (a + lambda_buyer l) / (1 + lambda_buyer). */
  readonly ceiling: Rational;
  /** Least the seller takes: (l + lambda_seller a) / (1 + lambda_seller). */
  readonly floor: Rational;
  /** (a + l) / 2: both gain the same W. */
  readonly fair: Rational;
  /** Where a buyer opens: the seller's floor plus `fraction` of the way to the fair price. */
  readonly openingAsBuyer: Rational;
  /** Where a seller opens: the buyer's ceiling minus `fraction` of the way to the fair price. */
  readonly openingAsSeller: Rational;
  /** a > l: a price exists at which both gain, for any lambda below 1 (Lean `co_gia_cung_loi_iff`). */
  readonly worthDoing: boolean;
}

export interface DealPriceInput {
  readonly a: RationalLike;
  readonly l: RationalLike;
  readonly lambdaBuyer: RationalLike;
  readonly lambdaSeller: RationalLike;
  /** Opening fraction; a heuristic of the playbook, 1/4 by default. */
  readonly openingFraction: RationalLike;
}

/** Ceiling, floor, fair price and openings of a sale where the buyer gains `a` and the seller loses `l`. */
export function dealPrices(input: DealPriceInput): DealPrices {
  const a = r(input.a);
  const l = r(input.l);
  const lb = r(input.lambdaBuyer);
  const ls = r(input.lambdaSeller);
  const f = r(input.openingFraction);
  const ceiling = a.add(lb.mul(l)).div(lb.add(1));
  const floor = l.add(ls.mul(a)).div(ls.add(1));
  const fair = a.add(l).div(2);
  return {
    a,
    l,
    ceiling,
    floor,
    fair,
    openingAsBuyer: floor.add(f.mul(fair.sub(floor))),
    openingAsSeller: ceiling.sub(f.mul(ceiling.sub(fair))),
    worthDoing: a.gt(l),
  };
}

/** The opening of `role` from `prices`. */
export function openingFor(prices: DealPrices, role: Role): Rational {
  return role === "buyer" ? prices.openingAsBuyer : prices.openingAsSeller;
}

/** Score of an opportunity of surplus G: (1 - lambda) G / 2, your W at the fair price. */
export function opportunityScore(G: RationalLike, lambda: RationalLike): Rational {
  return Rational.ONE.sub(lambda).mul(G).div(2);
}

export interface SwapTerms {
  /** Cash you pay the partner so both gain alike: (dV_you - dV_partner) / 2; negative means the partner pays. */
  readonly cashToPartner: Rational;
  /** Your W at that cash: (1 - lambda)(dV_you + dV_partner) / 2. */
  readonly score: Rational;
}

/** A swap worth `dVYou` to you and `dVPartner` to the partner before cash, balanced at the fair price. */
export function swapTerms(dVYou: RationalLike, dVPartner: RationalLike, lambda: RationalLike): SwapTerms {
  const cashToPartner = r(dVYou).sub(dVPartner).div(2);
  return { cashToPartner, score: payerW(dVYou, dVPartner, lambda, cashToPartner) };
}

// ----------------------------------------------------------------------------- chain B -> A -> C

export interface ChainTrade {
  /** What B loses giving up the item. */
  readonly b: Rational;
  /** What C gains getting it. */
  readonly c: Rational;
  /** What A gains keeping it (A's fallback). */
  readonly u: Rational;
  readonly lambda: Rational;
  /** c - b. */
  readonly G: Rational;
  /** Least B takes from A when B knows the item ends with C: (b + lambda c) / (1 + lambda). */
  readonly p1MinIfBKnows: Rational;
  /** Least B takes when B thinks A keeps it: (b + lambda u) / (1 + lambda). */
  readonly p1MinIfBThinksU: Rational;
  /** Most C pays A: (c + lambda b) / (1 + lambda). */
  readonly p2Max: Rational;
  /** A gains only when p2 - p1 exceeds lambda G / (1 + lambda). */
  readonly marginNeeded: Rational;
  /** W_A + W_B + W_C = (1 - 2 lambda) G, whatever the prices. */
  readonly totalW: Rational;
  /** Some p1, p2 make all three gain: (1 - 2 lambda) G > 0, so lambda < 1/2 when G > 0. */
  readonly feasible: boolean;
  /** Fair price between A and C once A already holds the item: (c + u) / 2. */
  readonly holdupP2: Rational;
  /**
   * p1 at which the three gain the same W, totalW / 3 each: p1MinIfBKnows + totalW / (3(1 + lambda)). With
   * `p2Equal`, the chain's counterpart of the fair price of a two-party deal.
   */
  readonly p1Equal: Rational;
  /** p2 at which the three gain the same W: p2Max - totalW / (3(1 + lambda)). */
  readonly p2Equal: Rational;
  readonly wA: (p1: RationalLike, p2: RationalLike) => Rational;
  readonly wB: (p1: RationalLike) => Rational;
  readonly wC: (p2: RationalLike) => Rational;
  /** All three gain at these prices. */
  readonly allGain: (p1: RationalLike, p2: RationalLike) => boolean;
  /**
   * Most A pays B when buying first and C then buys with probability q at price p2 (holdupP2 by default):
   * [q((1 + lambda) p2 - lambda G) + (1 - q)(u + lambda b)] / (1 + lambda).
   */
  readonly p1MaxSequential: (q: RationalLike, p2?: RationalLike) => Rational;
}

/** The chain B -> A -> C with one lambda for all three, as in chien-thuat-thuong-luong.md. */
export function chainTrade(b: RationalLike, c: RationalLike, u: RationalLike, lambda: RationalLike): ChainTrade {
  const B = r(b);
  const C = r(c);
  const U = r(u);
  const lam = r(lambda);
  const one = lam.add(1);
  const G = C.sub(B);
  const totalW = Rational.ONE.sub(lam.mul(2)).mul(G);
  const holdupP2 = C.add(U).div(2);
  const p1Min = B.add(lam.mul(C)).div(one);
  const p2Max = C.add(lam.mul(B)).div(one);
  const equalShift = totalW.div(one.mul(3));
  const wA = (p1: RationalLike, p2: RationalLike) => one.mul(r(p2).sub(p1)).sub(lam.mul(G));
  const wB = (p1: RationalLike) => one.mul(p1).sub(B).sub(lam.mul(C));
  const wC = (p2: RationalLike) => C.add(lam.mul(B)).sub(one.mul(p2));
  return {
    b: B,
    c: C,
    u: U,
    lambda: lam,
    G,
    p1MinIfBKnows: p1Min,
    p1MinIfBThinksU: B.add(lam.mul(U)).div(one),
    p2Max,
    marginNeeded: lam.mul(G).div(one),
    totalW,
    feasible: totalW.gt(0),
    holdupP2,
    p1Equal: p1Min.add(equalShift),
    p2Equal: p2Max.sub(equalShift),
    wA,
    wB,
    wC,
    allGain: (p1, p2) => wA(p1, p2).gt(0) && wB(p1).gt(0) && wC(p2).gt(0),
    p1MaxSequential: (qBuy, p2 = holdupP2) => {
      const qq = r(qBuy);
      const sold = qq.mul(one.mul(p2).sub(lam.mul(G)));
      const kept = Rational.ONE.sub(qq).mul(U.add(lam.mul(B)));
      return sold.add(kept).div(one);
    },
  };
}

/** Total W of a group of `members` seats in a game of `players`, uniform weights, outsiders unchanged. */
export function coalitionW(players: number, members: number, G: RationalLike): Rational {
  return Rational.fraction(players - members, players - 1).mul(G);
}

// ----------------------------------------------------------------------------- blocking

export interface BlockTerms {
  /** What you gain using the item yourself. */
  readonly a: Rational;
  /** What the other buyer gains. */
  readonly c: Rational;
  /** What the holder loses. */
  readonly l: Rational;
  readonly lambda: Rational;
  /** c - l: the surplus of the deal you would block. */
  readonly G: Rational;
  /** Most you pay to buy the item before the other buyer does: (a + lambda c) / (1 + lambda). */
  readonly ceiling: Rational;
  /** What the other buyer must pay the holder to beat your ceiling: ceiling + lambda (c - a) / (1 + lambda). */
  readonly buyerMustPayAtLeast: Rational;
  /** Your W if the two make the deal without you, at any price: lambda G. */
  readonly lossIfIgnored: Rational;
  /** Blocking at price p beats letting the deal happen. */
  readonly worthBlockingAt: (p: RationalLike) => boolean;
}

/** Blocking a sale of an item from a holder who loses `l` to a buyer who gains `c`, when you would gain `a`. */
export function blockTerms(a: RationalLike, c: RationalLike, l: RationalLike, lambda: RationalLike): BlockTerms {
  const A = r(a);
  const C = r(c);
  const L = r(l);
  const lam = r(lambda);
  const one = lam.add(1);
  const ceiling = A.add(lam.mul(C)).div(one);
  return {
    a: A,
    c: C,
    l: L,
    lambda: lam,
    G: C.sub(L),
    ceiling,
    buyerMustPayAtLeast: ceiling.add(lam.mul(C.sub(A)).div(one)),
    lossIfIgnored: lam.mul(C.sub(L)),
    worthBlockingAt: (p) => r(p).lt(ceiling),
  };
}
