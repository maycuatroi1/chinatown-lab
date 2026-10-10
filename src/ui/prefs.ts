/**
 * Viewer preferences kept in localStorage. Storage can be missing or throw (private windows, blocked site data,
 * a file opened from disk), so every access is guarded and the visualizer works the same without it.
 */
const PREFIX = "chinatown-lab:";

export function readPref<T>(key: string, fallback: T, accept: (value: unknown) => value is T): T {
  try {
    const raw = globalThis.localStorage?.getItem(PREFIX + key);
    if (raw === null || raw === undefined) return fallback;
    const value: unknown = JSON.parse(raw);
    return accept(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the preference lasts for this page only.
  }
}

export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isSeatNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;
