/**
 * Progress of the exercises: Leitner boxes over the drill kinds, the accuracy and time of every kind, and the seed
 * that new questions come from. A kind is a card: a right answer moves it one box up, a wrong one sends it back to
 * box 1 and keeps the missed question to ask again. Box b comes due again after BOX_INTERVALS[b - 1] more
 * questions, so weak kinds come up often and learned ones now and then. The next question is the card due first.
 *
 * Progress lives in localStorage, which can be missing or throw (private windows, blocked site data, a file opened
 * from disk): every access is guarded, and the exercises run the same on progress kept in memory. Pure apart from
 * the storage passed in: no DOM, so Vitest covers it.
 */
import { mixSeed, isSeed, MAX_SEED } from "../../engine/rng.ts";
import { DRILL_KINDS, isDrillKind, type DrillKind } from "./drill.ts";

export const BOX_COUNT = 5;
/** Questions until a card in box b is due again, by box. */
export const BOX_INTERVALS: readonly number[] = Object.freeze([2, 4, 8, 16, 32]);
/** Questions of one round. */
export const ROUND_SIZE = 10;
/** Answers kept in the recent list. */
const RECENT = 50;
export const STORAGE_KEY = "chinatown-lab:drills";
const VERSION = 1;

export interface Card {
  /** 1 .. BOX_COUNT. */
  readonly box: number;
  /** The question count at which the card is due. */
  readonly due: number;
  /** Seed of the last question of this kind answered wrong, asked again next time; null when none is pending. */
  readonly retry: number | null;
}

export interface KindStats {
  readonly answered: number;
  readonly correct: number;
  /** Total time spent on the answers, in milliseconds. */
  readonly totalMs: number;
}

export interface AnswerRecord {
  readonly kind: DrillKind;
  readonly seed: number;
  readonly correct: boolean;
  readonly ms: number;
}

export interface DrillProgress {
  readonly version: typeof VERSION;
  /** Seed that new questions come from, with `issued`. */
  readonly base: number;
  /** New questions answered with this base. */
  readonly issued: number;
  /** Questions answered in all. */
  readonly step: number;
  readonly cards: Readonly<Record<DrillKind, Card>>;
  readonly stats: Readonly<Record<DrillKind, KindStats>>;
  /** Latest answers, newest last. */
  readonly recent: readonly AnswerRecord[];
}

/** The question to ask next. */
export interface Question {
  readonly kind: DrillKind;
  readonly seed: number;
  /** A question answered wrong before, asked again. */
  readonly retry: boolean;
}

function byKind<T>(make: (kind: DrillKind) => T): Record<DrillKind, T> {
  return Object.fromEntries(DRILL_KINDS.map((k) => [k, make(k)])) as Record<DrillKind, T>;
}

/** Progress with every card in box 1, due now, and no answers. */
export function freshProgress(base: number): DrillProgress {
  return {
    version: VERSION,
    base: isSeed(base) ? base : 0,
    issued: 0,
    step: 0,
    cards: byKind(() => ({ box: 1, due: 0, retry: null })),
    stats: byKind(() => ({ answered: 0, correct: 0, totalMs: 0 })),
    recent: [],
  };
}

/** Same boxes and statistics, new questions from another seed. */
export function withBase(progress: DrillProgress, base: number): DrillProgress {
  if (!isSeed(base)) throw new RangeError(`seed phải là số nguyên từ 0 tới ${MAX_SEED}, nhận ${base}`);
  return { ...progress, base, issued: 0 };
}

/** Seed of the next new question. */
export function newQuestionSeed(progress: DrillProgress): number {
  return mixSeed(progress.base, progress.issued);
}

/** The card due first (lowest due count, then lowest box, then kind order) and the question it asks. */
export function nextQuestion(progress: DrillProgress): Question {
  let kind = DRILL_KINDS[0] as DrillKind;
  for (const k of DRILL_KINDS) {
    const a = progress.cards[k];
    const b = progress.cards[kind];
    if (a.due < b.due || (a.due === b.due && a.box < b.box)) kind = k;
  }
  const retry = progress.cards[kind].retry;
  return retry === null ? { kind, seed: newQuestionSeed(progress), retry: false } : { kind, seed: retry, retry: true };
}

/** Progress after answering `question` right or wrong in `ms` milliseconds. */
export function recordAnswer(progress: DrillProgress, question: Question, correct: boolean, ms: number): DrillProgress {
  const step = progress.step + 1;
  const card = progress.cards[question.kind];
  const box = correct ? Math.min(BOX_COUNT, card.box + 1) : 1;
  const next: Card = { box, due: step + (BOX_INTERVALS[box - 1] as number), retry: correct ? null : question.seed };
  const stats = progress.stats[question.kind];
  const time = Math.max(0, Math.round(ms));
  return {
    ...progress,
    issued: progress.issued + (question.retry ? 0 : 1),
    step,
    cards: { ...progress.cards, [question.kind]: next },
    stats: {
      ...progress.stats,
      [question.kind]: {
        answered: stats.answered + 1,
        correct: stats.correct + (correct ? 1 : 0),
        totalMs: stats.totalMs + time,
      },
    },
    recent: [...progress.recent, { kind: question.kind, seed: question.seed, correct, ms: time }].slice(-RECENT),
  };
}

export interface Totals {
  readonly answered: number;
  readonly correct: number;
  /** Mean time per answer in milliseconds, or null before the first answer. */
  readonly meanMs: number | null;
}

export function totalsOf(stats: Iterable<KindStats>): Totals {
  let answered = 0;
  let correct = 0;
  let totalMs = 0;
  for (const s of stats) {
    answered += s.answered;
    correct += s.correct;
    totalMs += s.totalMs;
  }
  return { answered, correct, meanMs: answered === 0 ? null : totalMs / answered };
}

/** Kinds in each box, index 0 for box 1. */
export function boxesOf(progress: DrillProgress): DrillKind[][] {
  const boxes: DrillKind[][] = Array.from({ length: BOX_COUNT }, () => []);
  for (const k of DRILL_KINDS) boxes[progress.cards[k].box - 1]?.push(k);
  return boxes;
}

// ----------------------------------------------------------------------------- storage

/** The part of the Web Storage API the progress needs. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage of the page, or null where reaching it throws (blocked site data) or it does not exist. */
export function browserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function readCard(raw: unknown): Card | null {
  if (!isObject(raw)) return null;
  const { box, due, retry } = raw;
  if (!isCount(box) || box < 1 || box > BOX_COUNT || !isCount(due)) return null;
  if (retry !== null && !(isCount(retry) && isSeed(retry))) return null;
  return { box, due, retry };
}

function readStats(raw: unknown): KindStats | null {
  if (!isObject(raw)) return null;
  const { answered, correct, totalMs } = raw;
  if (!isCount(answered) || !isCount(correct) || correct > answered || !isCount(totalMs)) return null;
  return { answered, correct, totalMs };
}

function readRecord(raw: unknown): AnswerRecord | null {
  if (!isObject(raw)) return null;
  const { kind, seed, correct, ms } = raw;
  if (!isDrillKind(kind) || !isCount(seed) || !isSeed(seed) || typeof correct !== "boolean" || !isCount(ms)) return null;
  return { kind, seed, correct, ms };
}

/** Progress from stored JSON, or null when it is not progress of this version. Kinds added since start fresh. */
export function parseProgress(raw: unknown): DrillProgress | null {
  if (!isObject(raw) || raw.version !== VERSION) return null;
  const { base, issued, step, cards, stats, recent } = raw;
  if (!isCount(base) || !isSeed(base) || !isCount(issued) || !isCount(step)) return null;
  if (!isObject(cards) || !isObject(stats) || !Array.isArray(recent)) return null;
  const fresh = freshProgress(base);
  const readCards: Partial<Record<DrillKind, Card>> = {};
  const readKindStats: Partial<Record<DrillKind, KindStats>> = {};
  for (const k of DRILL_KINDS) {
    const card = k in cards ? readCard(cards[k]) : fresh.cards[k];
    const stat = k in stats ? readStats(stats[k]) : fresh.stats[k];
    if (card === null || stat === null) return null;
    readCards[k] = card;
    readKindStats[k] = stat;
  }
  const records = recent.map(readRecord);
  if (records.some((r) => r === null)) return null;
  return {
    version: VERSION,
    base,
    issued,
    step,
    cards: readCards as Record<DrillKind, Card>,
    stats: readKindStats as Record<DrillKind, KindStats>,
    recent: (records as AnswerRecord[]).slice(-RECENT),
  };
}

/**
 * What loading found: saved progress, nothing saved yet, saved data that is not progress (started fresh, the
 * data is left until the next save), or storage that cannot be read.
 */
export type LoadStatus = "loaded" | "empty" | "invalid" | "blocked";

/** Progress from `storage`, or fresh progress from `base` when there is none or it cannot be read. Never throws. */
export function loadProgress(
  storage: StorageLike | null,
  base: number,
): { readonly progress: DrillProgress; readonly status: LoadStatus } {
  if (storage === null) return { progress: freshProgress(base), status: "blocked" };
  let text: string | null;
  try {
    text = storage.getItem(STORAGE_KEY);
  } catch {
    return { progress: freshProgress(base), status: "blocked" };
  }
  if (text === null) return { progress: freshProgress(base), status: "empty" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { progress: freshProgress(base), status: "invalid" };
  }
  const progress = parseProgress(raw);
  return progress === null ? { progress: freshProgress(base), status: "invalid" } : { progress, status: "loaded" };
}

/** Writes `progress`; false when storage is missing, blocked or full, so the page can say it is not kept. */
export function saveProgress(storage: StorageLike | null, progress: DrillProgress): boolean {
  if (storage === null) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}
