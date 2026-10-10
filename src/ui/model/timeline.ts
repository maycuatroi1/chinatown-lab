/**
 * The frames the visualizer steps through: the board before the first deal, then the board after every phase of
 * every year as the replay's phase_end snapshots record it, each frame with the events of its phase. Everything
 * the panels show is derived from a replay and a frame here. Pure: no DOM, so Node tests cover it.
 */
import { RULES, type Phase } from "../../rules/index.ts";
import { LOT_COUNT, SHOP_IDS, SHOP_TYPES, type ShopId } from "../../engine/board.ts";
import { findShops, type Shop } from "../../engine/shops.ts";
import type { Replay, ReplayEvent, ReplaySnapshot } from "../../replay/schema.ts";

export type FramePhase = Phase | "start";

export type DealEvent = Extract<ReplayEvent, { type: "deal" }>;
export type KeepEvent = Extract<ReplayEvent, { type: "keep" }>;
export type DrawEvent = Extract<ReplayEvent, { type: "draw" }>;
export type OfferEvent = Extract<ReplayEvent, { type: "offer" }>;
export type PassEvent = Extract<ReplayEvent, { type: "pass" }>;
export type PlaceEvent = Extract<ReplayEvent, { type: "place" }>;
export type IncomeEvent = Extract<ReplayEvent, { type: "income" }>;
export type TradeEvent = OfferEvent | PassEvent;

export interface Frame {
  /** Position in the timeline, from 0. */
  readonly index: number;
  /** Year 1..years.count; 0 for the start frame. */
  readonly year: number;
  readonly phase: FramePhase;
  /** The board when this phase ends (hidden parts included). */
  readonly state: ReplaySnapshot;
  /** Events of this phase in order, without the phase_end that closes it. */
  readonly events: readonly ReplayEvent[];
  /** Index in `replay.events` of the phase_end of this frame; -1 for the start frame. */
  readonly end: number;
  /** Lots whose owner or shop tile differ from the previous frame. */
  readonly changed: ReadonlySet<number>;
}

/** The board before the first deal: starting money, no owners, no tiles, the full deck and bag. */
export function startSnapshot(players: number): ReplaySnapshot {
  return {
    money: new Array<number>(players).fill(RULES.startingMoney),
    owner: new Array<number | null>(LOT_COUNT).fill(null),
    shop: new Array<ShopId | null>(LOT_COUNT).fill(null),
    hands: Array.from({ length: players }, () => []),
    deck: LOT_COUNT,
    bag: SHOP_TYPES.reduce((n, t) => n + t.copies, 0),
  };
}

/** Frames of `replay`: the start, then one per phase_end event. Events after the last phase_end are ignored. */
export function buildTimeline(replay: Replay): Frame[] {
  let previous = startSnapshot(replay.config.players);
  const frames: Frame[] = [
    { index: 0, year: 0, phase: "start", state: previous, events: [], end: -1, changed: new Set<number>() },
  ];
  let pending: ReplayEvent[] = [];
  replay.events.forEach((event, i) => {
    if (event.type !== "phase_end") {
      pending.push(event);
      return;
    }
    const { state } = event;
    const changed = new Set<number>();
    for (let k = 0; k < state.owner.length; k++) {
      if (state.owner[k] !== previous.owner[k] || state.shop[k] !== previous.shop[k]) changed.add(k + 1);
    }
    frames.push({ index: frames.length, year: event.year, phase: event.phase, state, events: pending, end: i, changed });
    previous = state;
    pending = [];
  });
  return frames;
}

// ----------------------------------------------------------------------------- navigation

/** Index of the frame of `phase` in `year`, or -1. */
export function frameOf(frames: readonly Frame[], year: number, phase: Phase): number {
  return frames.findIndex((f) => f.year === year && f.phase === phase);
}

/**
 * The frame one year after (`delta` 1) or before (-1) frame `index`, at the same phase. From the start frame,
 * forward goes to the first phase of year 1; back from year 1 goes to the start; past the last year goes to the
 * last frame.
 */
export function stepYear(frames: readonly Frame[], index: number, delta: 1 | -1): number {
  const frame = frames[index];
  const last = frames.length - 1;
  if (frame === undefined) return 0;
  const phase: Phase = frame.phase === "start" ? (RULES.phases[0] as Phase) : frame.phase;
  const year = frame.phase === "start" ? (delta > 0 ? 1 : 0) : frame.year + delta;
  if (year < 1) return 0;
  const target = frameOf(frames, year, phase);
  if (target >= 0) return target;
  return delta > 0 ? last : 0;
}

/** Years that have at least one frame, ascending. */
export function yearsOf(frames: readonly Frame[]): number[] {
  return [...new Set(frames.filter((f) => f.year > 0).map((f) => f.year))].sort((a, b) => a - b);
}

// ----------------------------------------------------------------------------- derived views

/** Offers and passes made by the end of `frame`: of the frame's year only, or of the whole game so far. */
export function tradeEvents(replay: Replay, frame: Frame, scope: "year" | "game"): TradeEvent[] {
  const out: TradeEvent[] = [];
  for (const e of replay.events.slice(0, frame.end + 1)) {
    if ((e.type === "offer" || e.type === "pass") && (scope === "game" || e.year === frame.year)) out.push(e);
  }
  return out;
}

/** Income events paid by the end of `frame`, in year order. */
export function incomesUpTo(replay: Replay, frame: Frame): IncomeEvent[] {
  return replay.events.slice(0, frame.end + 1).filter((e): e is IncomeEvent => e.type === "income");
}

/** Shops on the board of `state`, as the engine finds them (same owner, same type, adjacent in one district). */
export function shopsOf(state: ReplaySnapshot): Shop[] {
  return findShops([null, ...state.owner], [null, ...state.shop]);
}

export interface HandCount {
  readonly shop: ShopId;
  readonly count: number;
}

/** Tiles of a hand counted by type, in spec order. */
export function handCounts(hand: readonly ShopId[]): HandCount[] {
  const counts = new Map<ShopId, number>();
  for (const id of hand) counts.set(id, (counts.get(id) ?? 0) + 1);
  const known = SHOP_IDS.filter((id) => counts.has(id));
  const unknown = [...counts.keys()].filter((id) => !SHOP_IDS.includes(id)).sort();
  return [...known, ...unknown].map((shop) => ({ shop, count: counts.get(shop) as number }));
}

export interface SeatView {
  readonly seat: number;
  readonly bot: string;
  readonly money: number;
  readonly hand: readonly HandCount[];
  readonly handSize: number;
  /** Lots the seat owns, with and without a tile. */
  readonly lots: number;
  readonly emptyLots: number;
  readonly builtLots: number;
  /** Income paid to the seat in the frame's year, or null when that year has not been paid yet. */
  readonly incomeThisYear: number | null;
  /** Income paid to the seat in every year up to the frame. */
  readonly incomeTotal: number;
}

export function seatViews(replay: Replay, frame: Frame): SeatView[] {
  const { state } = frame;
  const incomes = incomesUpTo(replay, frame);
  const thisYear = incomes.find((e) => e.year === frame.year) ?? null;
  return replay.seats.map((s, seat) => {
    let lots = 0;
    let builtLots = 0;
    state.owner.forEach((owner, k) => {
      if (owner !== seat) return;
      lots++;
      if (state.shop[k] !== null) builtLots++;
    });
    const handList = state.hands[seat] ?? [];
    return {
      seat,
      bot: s.bot,
      money: state.money[seat] ?? 0,
      hand: handCounts(handList),
      handSize: handList.length,
      lots,
      emptyLots: lots - builtLots,
      builtLots,
      incomeThisYear: thisYear === null ? null : (thisYear.totals[seat] ?? 0),
      incomeTotal: incomes.reduce((sum, e) => sum + (e.totals[seat] ?? 0), 0),
    };
  });
}

/** True when `frame` is the last one of a finished game, where the replay's result applies. */
export function isFinal(frames: readonly Frame[], frame: Frame): boolean {
  return frame.index === frames.length - 1 && frame.index > 0;
}
