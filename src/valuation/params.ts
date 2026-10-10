/**
 * The heuristic parts of the valuation, as parameters. chien-thuat-thuong-luong.md marks them as experience rather
 * than theorems, and the self-play tournaments of the lab are where they get tuned, so none is written into a
 * formula. Browser-safe: no Node API.
 */
import { DEFAULT_SEARCH_LIMIT } from "./placement.ts";
import { Rational, type RationalLike } from "./rational.ts";

export interface ValuationParams {
  /** Share of the way from the other side's limit to the fair price where an opening offer sits. */
  readonly openingFraction: Rational;
  /**
   * Weights lambda by rank of the opponents' projected scores, leader first, keyed by the number of opponents. A
   * count with no entry gets linear weights (n, n - 1, ..., 1) / (n(n + 1)/2).
   */
  readonly rankWeights: Readonly<Record<number, readonly Rational[]>>;
  /** Cap on the assignments enumerated for one group of empty lots before a greedy plan stands in. */
  readonly searchLimit: number;
}

export const DEFAULT_VALUATION_PARAMS: ValuationParams = Object.freeze({
  openingFraction: Rational.fraction(1, 4),
  // "0,5 tới 0,6 cho người dẫn, 0,3 cho người thứ hai, 0,1 cho người cuối" for a 4-player game.
  rankWeights: Object.freeze({ 3: Object.freeze(["3/5", "3/10", "1/10"].map((w) => Rational.parse(w))) }),
  searchLimit: DEFAULT_SEARCH_LIMIT,
});

export interface ValuationParamsInput {
  readonly openingFraction?: RationalLike;
  readonly rankWeights?: Readonly<Record<number, readonly RationalLike[]>>;
  readonly searchLimit?: number;
}

/** The default parameters with `overrides` applied. Rank weights must be non-negative and sum to 1. */
export function valuationParams(overrides: ValuationParamsInput = {}): ValuationParams {
  const rankWeights: Record<number, readonly Rational[]> = { ...DEFAULT_VALUATION_PARAMS.rankWeights };
  for (const [key, list] of Object.entries(overrides.rankWeights ?? {})) {
    const weights = list.map((w) => Rational.of(w));
    if (weights.length !== Number(key) || weights.some((w) => w.sign() < 0) || !Rational.sum(weights).eq(1)) {
      throw new RangeError(`trọng số cho ${key} đối thủ phải gồm ${key} số không âm có tổng 1`);
    }
    rankWeights[Number(key)] = Object.freeze(weights);
  }
  const searchLimit = overrides.searchLimit ?? DEFAULT_VALUATION_PARAMS.searchLimit;
  if (!Number.isInteger(searchLimit) || searchLimit < 1) {
    throw new RangeError("searchLimit phải là số nguyên dương");
  }
  return Object.freeze({
    openingFraction: Rational.of(overrides.openingFraction ?? DEFAULT_VALUATION_PARAMS.openingFraction),
    rankWeights: Object.freeze(rankWeights),
    searchLimit,
  });
}

/** Linear rank weights for `opponents` opponents: n, n - 1, ..., 1 over their sum. */
export function linearRankWeights(opponents: number): Rational[] {
  const total = (opponents * (opponents + 1)) / 2;
  return Array.from({ length: opponents }, (_, i) => Rational.fraction(opponents - i, total));
}
