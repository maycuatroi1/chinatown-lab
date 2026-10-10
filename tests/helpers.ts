import { ALL_LOTS, LOT_COUNT, neighboursOf, SHOP_TYPES } from "../src/engine/board.ts";
import type { Agent, SeatSpec } from "../src/engine/agent.ts";
import type { GameState } from "../src/engine/observation.ts";
import type { Rng } from "../src/engine/rng.ts";
import type { ShopId } from "../src/engine/types.ts";
import { botSeat } from "../src/bots/index.ts";

/** An agent that keeps the first cards dealt, passes, rejects every offer and places nothing, unless overridden. */
export function scripted(overrides: Partial<Agent> = {}): Agent {
  return {
    keep: (r) => r.dealt.slice(0, r.keep),
    trade: () => null,
    respond: () => false,
    place: () => [],
    ...overrides,
  };
}

export function scriptedSeat(name: string, overrides: Partial<Agent> = {}): SeatSpec {
  return { name, create: () => scripted(overrides) };
}

export function randomSeats(players: number): SeatSpec[] {
  return Array.from({ length: players }, () => botSeat("random"));
}

/**
 * A path of `length` lots in which consecutive lots are adjacent and no other two lots are, so tiles placed on a
 * prefix and a suffix of it form separate shops until the lots between them are filled. Searched on the board of
 * the spec, so the tests follow the grid instead of naming lot numbers.
 */
export function inducedPath(length: number, mustContain?: number): number[] {
  const path: number[] = [];
  const onPath = new Set<number>();
  const extend = (): boolean => {
    if (path.length === length) return mustContain === undefined || onPath.has(mustContain);
    const last = path[path.length - 1] as number;
    for (const next of neighboursOf(last)) {
      if (onPath.has(next)) continue;
      // Induced: the new lot touches only the previous lot of the path.
      if (neighboursOf(next).some((n) => n !== last && onPath.has(n))) continue;
      path.push(next);
      onPath.add(next);
      if (extend()) return true;
      path.pop();
      onPath.delete(next);
    }
    return false;
  };
  for (const start of ALL_LOTS) {
    path.length = 0;
    onPath.clear();
    path.push(start);
    onPath.add(start);
    if (extend()) return [...path];
  }
  throw new Error(`không có đường ${length} lô trên bàn`);
}

/** Empty board arrays as findShops takes them (index = lot, index 0 unused). */
export function emptyBoard(): { owner: (number | null)[]; shop: (ShopId | null)[] } {
  return {
    owner: new Array<number | null>(LOT_COUNT + 1).fill(null),
    shop: new Array<ShopId | null>(LOT_COUNT + 1).fill(null),
  };
}

/** A shop type of size `size` from the spec. */
export function typeOfSize(size: number): ShopId {
  const t = SHOP_TYPES.find((x) => x.size === size);
  if (t === undefined) throw new Error(`spec không có loại cửa hàng cỡ ${size}`);
  return t.id;
}

export function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

/**
 * A copy of `state` that differs from it only in what `seat` must not know: the money of the other seats, the
 * cards dealt to the other seats (where discarded cards are until they go back), and the order and content of
 * the deck and the order of the bag.
 */
export function withOtherSecrets(state: GameState, seat: number, rng: Rng): GameState {
  const s = structuredClone(state) as GameState;
  s.money = s.money.map((m, k) => (k === seat ? m : m + 1000 * (k + 1)));
  const spare = rng.shuffle([...s.deck]);
  s.dealt = s.dealt.map((hand, k) => {
    if (k === seat || hand === null) return hand;
    return hand.map((lot) => spare.pop() ?? lot);
  });
  s.deck = rng.shuffle(s.deck.map((lot) => (lot % LOT_COUNT) + 1));
  s.bag = rng.shuffle([...s.bag]);
  return s;
}
