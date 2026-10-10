/**
 * Statistics for simulation summaries. Browser-safe: no Node API.
 */

/** z for a two-sided 95% interval. */
export const Z95 = 1.959963984540054;

export interface Interval {
  readonly low: number;
  readonly high: number;
}

/**
 * Wilson score interval for a proportion: `successes` out of `trials`, at the confidence given by `z`. Shared
 * wins count as fractions, so `successes` need not be an integer.
 */
export function wilson(successes: number, trials: number, z = Z95): Interval {
  if (trials <= 0) return { low: 0, high: 1 };
  const p = successes / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const centre = (p + z2 / (2 * trials)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + z2 / (4 * trials * trials))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Mean and the half-width of its normal 95% interval. */
export function meanWithHalfWidth(values: readonly number[], z = Z95): { mean: number; half: number } {
  const n = values.length;
  if (n === 0) return { mean: 0, half: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, half: 0 };
  const variance = values.reduce((a, v) => a + (v - mean) * (v - mean), 0) / (n - 1);
  return { mean, half: z * Math.sqrt(variance / n) };
}
