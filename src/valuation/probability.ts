/**
 * Draw probabilities and multi-year option values, exact.
 *
 * Your tiles up to year s are a uniform random subset of the bag as it is now, whatever turn you draw on and
 * however the others draw in between (Lean `tay_bai_deu`), so the number of tiles of type X among your D draws is
 * hypergeometric (`xac_suat_it_nhat_r_X`). An upgrade worth `delta` a year once it is done in year T is worth
 * delta x sum over s of Pr[T <= s] (`tong_duoi`). Browser-safe: no Node API.
 */
import { RULES } from "../rules/index.ts";
import { tilesDrawnIn } from "./income.ts";
import { Rational, type RationalLike } from "./rational.ts";

const binomials = new Map<number, bigint[]>();

/** C(n, k) exactly; 0 when k < 0 or k > n. */
export function binomial(n: number, k: number): bigint {
  if (!Number.isInteger(n) || !Number.isInteger(k) || n < 0) throw new RangeError(`C(${n}, ${k}) không xác định`);
  if (k < 0 || k > n) return 0n;
  let row = binomials.get(n);
  if (row === undefined) {
    row = [1n];
    for (let j = 1; j <= n; j++) row.push(((row[j - 1] as bigint) * BigInt(n - j + 1)) / BigInt(j));
    binomials.set(n, row);
  }
  return row[k] as bigint;
}

function checkDraw(bag: number, inBag: number, draws: number): void {
  const ok = [bag, inBag, draws].every((v) => Number.isInteger(v) && v >= 0) && inBag <= bag && draws <= bag;
  if (!ok) throw new RangeError(`cần 0 <= m <= K và 0 <= D <= K, nhận K=${bag}, m=${inBag}, D=${draws}`);
}

/**
 * Pr[exactly j tiles of type X among `draws` tiles drawn from a bag of `bag` tiles of which `inBag` are X], for
 * j = 0 .. min(inBag, draws): C(m, j) C(K - m, D - j) / C(K, D).
 */
export function hypergeometric(bag: number, inBag: number, draws: number): Rational[] {
  checkDraw(bag, inBag, draws);
  const total = binomial(bag, draws);
  const out: Rational[] = [];
  for (let j = 0; j <= Math.min(inBag, draws); j++) {
    out.push(Rational.fraction(binomial(inBag, j) * binomial(bag - inBag, draws - j), total));
  }
  return out;
}

/** Pr[at least `need` tiles of type X among the draws]; 1 when `need` <= 0. */
export function atLeast(bag: number, inBag: number, draws: number, need: number): Rational {
  if (need <= 0) return Rational.ONE;
  return Rational.sum(hypergeometric(bag, inBag, draws).slice(need));
}

/**
 * Tiles one seat draws from the end of `year` on: for each later year s up to the last, the seat's draws in
 * years year + 1 .. s (Table 1).
 */
export function drawSchedule(players: number, year: number): Map<number, number> {
  const out = new Map<number, number>();
  let draws = 0;
  for (let s = year + 1; s <= RULES.endOfGame.afterYear; s++) {
    draws += tilesDrawnIn(players, s);
    out.set(s, draws);
  }
  return out;
}

export interface CompletionQuery {
  /** Tiles in the bag now. */
  readonly bag: number;
  /** Tiles of the wanted type in the bag now. */
  readonly inBag: number;
  /** Tiles of that type the upgrade still needs. */
  readonly need: number;
  readonly players: number;
  /** Current year; the draws counted are those of the later years. */
  readonly year: number;
  /** Last year whose draws count; later years keep its probability. Defaults to the last year of the game. */
  readonly throughYear?: number;
}

/**
 * Pr[T <= s] for every later year s: the chance that the seat's own draws of years year + 1 .. s hold at least
 * `need` tiles of the type. Trades for the tile are not counted.
 */
export function completionByYear(query: CompletionQuery): Map<number, Rational> {
  const { bag, inBag, need, players, year } = query;
  const through = query.throughYear ?? RULES.endOfGame.afterYear;
  const out = new Map<number, Rational>();
  let last = Rational.ZERO;
  for (const [s, draws] of drawSchedule(players, year)) {
    if (s <= through) last = atLeast(bag, inBag, Math.min(draws, bag), need);
    out.set(s, last);
  }
  return out;
}

/**
 * O = delta x sum over s of Pr[T <= s], from the first year in `byYear` to `lastYear`. `byYear[s]` is Pr[T <= s];
 * a year without an entry keeps the probability of the year before, since no draw counted after it.
 */
export function optionValue(
  delta: RationalLike,
  byYear: ReadonlyMap<number, RationalLike> | Readonly<Record<string, RationalLike>>,
  lastYear: number = RULES.endOfGame.afterYear,
): Rational {
  const entries: [number, Rational][] =
    byYear instanceof Map
      ? [...byYear].map(([s, p]) => [s, Rational.of(p)])
      : Object.entries(byYear).map(([s, p]) => [Number(s), Rational.of(p)]);
  if (entries.length === 0) return Rational.ZERO;
  entries.sort((a, b) => a[0] - b[0]);
  const known = new Map(entries);
  let p = Rational.ZERO;
  let tail = Rational.ZERO;
  for (let s = entries[0]?.[0] as number; s <= lastYear; s++) {
    p = known.get(s) ?? p;
    tail = tail.add(p);
  }
  return Rational.of(delta).mul(tail);
}
