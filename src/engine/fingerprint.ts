/**
 * Fingerprint of the loaded rules, written into every replay so a replay recorded under other rules is refused
 * with a clear message instead of failing somewhere in the middle. Not a security hash. Browser-safe.
 */
import { RULES } from "../rules/index.ts";

/** cyrb53 (bryc): a fast 53-bit string hash. */
function cyrb53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** 14 hex digits that change whenever any value of rules/rules.json changes. */
export function fingerprintOf(value: unknown): string {
  return cyrb53(JSON.stringify(value)).toString(16).padStart(14, "0");
}

export const RULES_FINGERPRINT = fingerprintOf(RULES);
