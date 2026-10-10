/**
 * Exact rational numbers for the valuation module.
 *
 * Prices, relative values W, probabilities and option values are fractions such as 280/3 or 28/145; a float would
 * round them, and a comparison such as "W > 0 exactly at p_max" would then depend on rounding. `Rational` keeps a
 * reduced fraction of two bigints with a positive denominator, so equal values have equal fields and `toString`
 * writes the same text as rules/golden-cases.json ("120", "-40", "280/3"). Browser-safe: no Node API.
 */

/** Anything `Rational.of` accepts: a rational, a safe integer, a bigint, or text such as "280/3" or "0.7". */
export type RationalLike = Rational | number | bigint | string;

function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

const FRACTION = /^(-?\d+)(?:\/(\d+))?$/;
const DECIMAL = /^(-?)(\d+)\.(\d+)$/;

export class Rational {
  /** Numerator; carries the sign. */
  readonly num: bigint;
  /** Denominator; always positive and coprime with `num`. */
  readonly den: bigint;

  private constructor(num: bigint, den: bigint) {
    this.num = num;
    this.den = den;
    Object.freeze(this);
  }

  static readonly ZERO: Rational = new Rational(0n, 1n);
  static readonly ONE: Rational = new Rational(1n, 1n);

  /** The fraction num/den in lowest terms; throws when den is 0. */
  static fraction(num: bigint | number, den: bigint | number = 1n): Rational {
    const n = typeof num === "bigint" ? num : Rational.integer(num);
    const d = typeof den === "bigint" ? den : Rational.integer(den);
    if (d === 0n) throw new RangeError("mẫu số bằng 0");
    const g = gcd(n, d);
    const sign = d < 0n ? -1n : 1n;
    return new Rational((sign * n) / g, (sign * d) / g);
  }

  /** `value` as a rational. Numbers must be safe integers: a float would bring its rounding in. */
  static of(value: RationalLike): Rational {
    if (value instanceof Rational) return value;
    if (typeof value === "bigint") return new Rational(value, 1n);
    if (typeof value === "number") return new Rational(Rational.integer(value), 1n);
    return Rational.parse(value);
  }

  /** Parses "7", "-40", "280/3" or a decimal such as "0.7" or "-1.25". */
  static parse(text: string): Rational {
    const trimmed = text.trim();
    const f = FRACTION.exec(trimmed);
    if (f !== null) return Rational.fraction(BigInt(f[1] as string), BigInt(f[2] ?? "1"));
    const d = DECIMAL.exec(trimmed);
    if (d !== null) {
      const digits = d[3] as string;
      const magnitude = BigInt((d[2] as string) + digits);
      return Rational.fraction(d[1] === "-" ? -magnitude : magnitude, 10n ** BigInt(digits.length));
    }
    throw new RangeError(`không đọc được số hữu tỉ "${text}"`);
  }

  private static integer(value: number): bigint {
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`cần số nguyên an toàn để giữ giá trị chính xác, nhận ${value}`);
    }
    return BigInt(value);
  }

  static sum(values: Iterable<RationalLike>): Rational {
    let total = Rational.ZERO;
    for (const v of values) total = total.add(v);
    return total;
  }

  static min(first: RationalLike, ...rest: RationalLike[]): Rational {
    let best = Rational.of(first);
    for (const v of rest) if (Rational.of(v).lt(best)) best = Rational.of(v);
    return best;
  }

  static max(first: RationalLike, ...rest: RationalLike[]): Rational {
    let best = Rational.of(first);
    for (const v of rest) if (Rational.of(v).gt(best)) best = Rational.of(v);
    return best;
  }

  add(other: RationalLike): Rational {
    const o = Rational.of(other);
    return Rational.fraction(this.num * o.den + o.num * this.den, this.den * o.den);
  }

  sub(other: RationalLike): Rational {
    const o = Rational.of(other);
    return Rational.fraction(this.num * o.den - o.num * this.den, this.den * o.den);
  }

  mul(other: RationalLike): Rational {
    const o = Rational.of(other);
    return Rational.fraction(this.num * o.num, this.den * o.den);
  }

  div(other: RationalLike): Rational {
    const o = Rational.of(other);
    if (o.num === 0n) throw new RangeError("chia cho 0");
    return Rational.fraction(this.num * o.den, this.den * o.num);
  }

  neg(): Rational {
    return new Rational(-this.num, this.den);
  }

  abs(): Rational {
    return this.num < 0n ? this.neg() : this;
  }

  /** -1, 0 or 1 as this is below, equal to or above `other`. */
  cmp(other: RationalLike): -1 | 0 | 1 {
    const o = Rational.of(other);
    const left = this.num * o.den;
    const right = o.num * this.den;
    return left < right ? -1 : left > right ? 1 : 0;
  }

  eq(other: RationalLike): boolean {
    return this.cmp(other) === 0;
  }

  lt(other: RationalLike): boolean {
    return this.cmp(other) < 0;
  }

  le(other: RationalLike): boolean {
    return this.cmp(other) <= 0;
  }

  gt(other: RationalLike): boolean {
    return this.cmp(other) > 0;
  }

  ge(other: RationalLike): boolean {
    return this.cmp(other) >= 0;
  }

  sign(): -1 | 0 | 1 {
    return this.num < 0n ? -1 : this.num > 0n ? 1 : 0;
  }

  isZero(): boolean {
    return this.num === 0n;
  }

  isInteger(): boolean {
    return this.den === 1n;
  }

  /** Largest integer not above this value. */
  floor(): bigint {
    const q = this.num / this.den;
    return this.num < 0n && q * this.den !== this.num ? q - 1n : q;
  }

  /** Smallest integer not below this value. */
  ceil(): bigint {
    return -this.neg().floor();
  }

  /** The nearest double; for display and for code that does not need exactness. */
  toNumber(): number {
    return Number(this.num) / Number(this.den);
  }

  /** "120", "-40" or "280/3": the notation of rules/golden-cases.json. */
  toString(): string {
    return this.den === 1n ? this.num.toString() : `${this.num.toString()}/${this.den.toString()}`;
  }

  toJSON(): string {
    return this.toString();
  }
}

/** Shorthand for `Rational.of`. */
export function q(value: RationalLike): Rational {
  return Rational.of(value);
}
