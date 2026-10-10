import { describe, expect, it } from "vitest";
import { MAX_SEED, Rng, isSeed } from "../src/engine/rng.ts";

const draws = (rng: Rng, n: number) => Array.from({ length: n }, () => rng.nextU32());

describe("Rng", () => {
  it("gives the same numbers for the same seed and stream", () => {
    expect(draws(Rng.create(42, 1), 50)).toEqual(draws(Rng.create(42, 1), 50));
  });

  it("gives different numbers for another seed or another stream", () => {
    const base = draws(Rng.create(42, 1), 20);
    expect(draws(Rng.create(43, 1), 20)).not.toEqual(base);
    expect(draws(Rng.create(42, 2), 20)).not.toEqual(base);
  });

  it("keeps a fixed sequence across versions of the code", () => {
    // Replays depend on this sequence; changing the generator changes every replay.
    expect(draws(Rng.create(1, 0), 4)).toEqual([3240561210, 145120409, 2164767581, 507745932]);
  });

  it("returns unsigned 32-bit integers and floats in [0, 1)", () => {
    const rng = Rng.create(7);
    for (let i = 0; i < 1000; i++) {
      const x = rng.nextU32();
      expect(Number.isInteger(x) && x >= 0 && x <= MAX_SEED).toBe(true);
      const f = rng.float();
      expect(f >= 0 && f < 1).toBe(true);
    }
  });

  it("draws integers below n roughly uniformly", () => {
    const rng = Rng.create(9);
    const counts = new Array<number>(6).fill(0);
    const n = 60000;
    for (let i = 0; i < n; i++) counts[rng.int(6)]! += 1;
    for (const c of counts) expect(Math.abs(c - n / 6)).toBeLessThan(n / 6 / 10);
  });

  it("shuffles into a permutation", () => {
    const items = Array.from({ length: 85 }, (_, i) => i + 1);
    const shuffled = Rng.create(3).shuffle([...items]);
    expect(shuffled).not.toEqual(items);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(items);
  });

  it("accepts only unsigned 32-bit seeds", () => {
    expect(isSeed(0) && isSeed(MAX_SEED)).toBe(true);
    for (const bad of [-1, 1.5, MAX_SEED + 1, Number.NaN]) {
      expect(isSeed(bad)).toBe(false);
      expect(() => Rng.create(bad)).toThrow(RangeError);
    }
  });
});
