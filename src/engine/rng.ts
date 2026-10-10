/**
 * Seeded random numbers for the engine and the bots.
 *
 * Every random choice in a game goes through an `Rng` built from the game seed and a stream number, so the same
 * seed gives the same game on every machine. The generator is sfc32 (Chris Doty-Humphrey's small fast counting
 * generator), seeded through a 32-bit integer hash; all arithmetic is 32-bit (`Math.imul`, `>>> 0`), which every
 * JavaScript engine computes the same way. Browser-safe: no Node API.
 */

/** Streams of one game. Separate streams keep the building-card deck, the tile bag and each bot independent. */
export const STREAM = {
  deck: 1,
  bag: 2,
  /** Stream of the bot in seat k is `bot + k`. */
  bot: 100,
} as const;

const TWO_POW_32 = 4294967296;

/** Largest seed accepted: seeds are unsigned 32-bit integers. */
export const MAX_SEED = TWO_POW_32 - 1;

/** True when `seed` is an integer in 0..2^32 - 1. */
export function isSeed(seed: number): boolean {
  return Number.isInteger(seed) && seed >= 0 && seed <= MAX_SEED;
}

/** Finalizer of MurmurHash3: a bijective 32-bit mix. */
function fmix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Hashes two 32-bit integers into one; used to derive the state of a stream from the game seed. */
export function mixSeed(seed: number, stream: number): number {
  return fmix32((fmix32(seed >>> 0) ^ Math.imul(stream >>> 0, 0x9e3779b9)) >>> 0);
}

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  private constructor(a: number, b: number, c: number, d: number) {
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
  }

  /** The generator of stream `stream` of the game with seed `seed` (an unsigned 32-bit integer). */
  static create(seed: number, stream = 0): Rng {
    if (!isSeed(seed)) throw new RangeError(`seed phải là số nguyên từ 0 tới ${MAX_SEED}, nhận ${seed}`);
    const base = mixSeed(seed, stream);
    const rng = new Rng(fmix32(base ^ 0x243f6a88), fmix32(base ^ 0x85a308d3), fmix32(base ^ 0x13198a2e), 1);
    // Warm up so that nearby seeds diverge fully before the first draw is used.
    for (let i = 0; i < 15; i++) rng.nextU32();
    return rng;
  }

  /** Next unsigned 32-bit integer. */
  nextU32(): number {
    const t = (((this.a + this.b) | 0) + this.d) | 0;
    this.d = (this.d + 1) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.c = (this.c + t) | 0;
    return t >>> 0;
  }

  /** Uniform float in [0, 1), a multiple of 2^-32. */
  float(): number {
    return this.nextU32() / TWO_POW_32;
  }

  /** Uniform integer in 0..n - 1, without modulo bias. `n` is an integer from 1 to 2^32. */
  int(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > TWO_POW_32) throw new RangeError(`n phải là số nguyên từ 1 tới 2^32, nhận ${n}`);
    const limit = TWO_POW_32 - (TWO_POW_32 % n);
    let x = this.nextU32();
    while (x >= limit) x = this.nextU32();
    return x % n;
  }

  /** True with probability `p`. */
  chance(p: number): boolean {
    return this.float() < p;
  }

  /** One element of a non-empty list, uniformly. */
  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("không chọn được từ danh sách rỗng");
    return items[this.int(items.length)] as T;
  }

  /** Shuffles `items` in place (Fisher-Yates) and returns it. */
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const tmp = items[i] as T;
      items[i] = items[j] as T;
      items[j] = tmp;
    }
    return items;
  }
}
