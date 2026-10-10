/**
 * Shops on the board and the income they pay.
 *
 * A shop is a maximal set of lots that hold tiles of one type, belong to one owner and are connected through
 * adjacent lots (same district, sharing a side). Tiles of different owners never join, even when adjacent.
 * Browser-safe: no Node API.
 */
import { LOT_COUNT, neighboursOf, shopIncome, shopType, type ShopId } from "./board.ts";

export interface Shop {
  readonly owner: number;
  readonly shop: ShopId;
  /** Lots of the shop, ascending. */
  readonly lots: readonly number[];
  /** Complete shops these tiles make after splitting an oversize shop. */
  readonly complete: number;
  /** Tiles in the incomplete remainder. */
  readonly remainder: number;
  /** Yearly income of the shop. */
  readonly income: number;
}

/**
 * Finds every shop on the board. `owner[lot]` and `shopAt[lot]` describe lot `lot` (index 0 is unused); a lot
 * with a tile must have an owner. Shops come sorted by owner, then by their smallest lot.
 */
export function findShops(owner: readonly (number | null)[], shopAt: readonly (ShopId | null)[]): Shop[] {
  const seen = new Uint8Array(LOT_COUNT + 1);
  const shops: Shop[] = [];
  for (let start = 1; start <= LOT_COUNT; start++) {
    const type = shopAt[start] ?? null;
    if (type === null || seen[start]) continue;
    const who = owner[start] ?? null;
    if (who === null) throw new Error(`lô ${start} có ô ${type} nhưng không có chủ`);
    const lots: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const lot = stack.pop() as number;
      lots.push(lot);
      for (const next of neighboursOf(lot)) {
        if (!seen[next] && shopAt[next] === type && owner[next] === who) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    lots.sort((a, b) => a - b);
    const { complete, remainder, income } = shopIncome(lots.length, shopType(type).size);
    shops.push({ owner: who, shop: type, lots, complete, remainder, income });
  }
  shops.sort((x, y) => x.owner - y.owner || (x.lots[0] as number) - (y.lots[0] as number));
  return shops;
}

/** Total yearly income of each seat from `shops`. */
export function incomeBySeat(shops: readonly Shop[], players: number): number[] {
  const totals = new Array<number>(players).fill(0);
  for (const s of shops) totals[s.owner] = (totals[s.owner] ?? 0) + s.income;
  return totals;
}
