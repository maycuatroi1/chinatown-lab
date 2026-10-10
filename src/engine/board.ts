/**
 * The board and the shop types as the engine uses them, derived from `RULES` once at load.
 *
 * Lots are numbered 1..LOT_COUNT as printed on the board. Two lots are adjacent when they share a side in the
 * grid of the same district; streets separate the districts, so lots in different districts are never adjacent.
 * Browser-safe: no Node API.
 */
import { RULES, type ShopType } from "../rules/index.ts";

export type ShopId = string;

/** Shop types in spec order; the index of a type in this list is its type index inside the engine. */
export const SHOP_TYPES: readonly ShopType[] = RULES.shopTypes;
export const SHOP_IDS: readonly ShopId[] = SHOP_TYPES.map((t) => t.id);

const SHOP_INDEX: ReadonlyMap<ShopId, number> = new Map(SHOP_IDS.map((id, i) => [id, i]));

/** Type index of a shop id, or -1 when the spec has no such type. */
export function shopIndex(id: ShopId): number {
  return SHOP_INDEX.get(id) ?? -1;
}

/** The shop type with this id; throws for an unknown id. */
export function shopType(id: ShopId): ShopType {
  const i = shopIndex(id);
  if (i < 0) throw new RangeError(`không có loại cửa hàng "${id}"`);
  return SHOP_TYPES[i] as ShopType;
}

interface BoardGeometry {
  readonly lotCount: number;
  /** `districtOf[lot]` is the district id of the lot; index 0 is unused. */
  readonly districtOf: readonly number[];
  /** `neighbours[lot]` lists the lots adjacent to the lot, ascending; index 0 is unused. */
  readonly neighbours: readonly (readonly number[])[];
}

function buildBoard(): BoardGeometry {
  const lots = RULES.board.districts.flatMap((d) => d.grid.flat().filter((v) => v !== 0));
  const lotCount = lots.length;
  const districtOf: number[] = new Array<number>(lotCount + 1).fill(0);
  const neighbours: number[][] = Array.from({ length: lotCount + 1 }, () => []);
  for (const district of RULES.board.districts) {
    const grid = district.grid;
    grid.forEach((row, r) => {
      row.forEach((lot, c) => {
        if (lot === 0) return;
        districtOf[lot] = district.id;
        for (const [dr, dc] of [
          [-1, 0],
          [1, 0],
          [0, -1],
          [0, 1],
        ] as const) {
          const other = grid[r + dr]?.[c + dc] ?? 0;
          if (other !== 0) (neighbours[lot] as number[]).push(other);
        }
      });
    });
  }
  for (const list of neighbours) list.sort((a, b) => a - b);
  return { lotCount, districtOf, neighbours };
}

const BOARD = buildBoard();

/** Number of building lots; they are numbered 1..LOT_COUNT. */
export const LOT_COUNT = BOARD.lotCount;

/** True when `lot` is the number of a building lot. */
export function isLot(lot: number): boolean {
  return Number.isInteger(lot) && lot >= 1 && lot <= LOT_COUNT;
}

/** District id of a lot. */
export function districtOf(lot: number): number {
  return BOARD.districtOf[lot] ?? 0;
}

/** Lots adjacent to `lot` (same district, sharing a side), ascending. */
export function neighboursOf(lot: number): readonly number[] {
  return BOARD.neighbours[lot] ?? [];
}

/** Every lot number, ascending. */
export const ALL_LOTS: readonly number[] = Array.from({ length: LOT_COUNT }, (_, i) => i + 1);

/** Income of one connected shop of `tiles` same-owner tiles of a type of size `size`, split as the rules say. */
export interface ShopIncome {
  /** Complete shops the tiles make: floor(tiles / size). */
  readonly complete: number;
  /** Tiles left over in the incomplete part: tiles mod size. */
  readonly remainder: number;
  /** Yearly income: complete shops at the Table 2 complete rate, plus the remainder at the incomplete rate. */
  readonly income: number;
}

/**
 * Splits an oversize shop into floor(n/s) complete shops and one remainder shop, and pays each by Table 2
 * (`RULES.income`).
 */
export function shopIncome(tiles: number, size: number): ShopIncome {
  if (!Number.isInteger(tiles) || tiles < 0) throw new RangeError(`số ô phải là số nguyên không âm, nhận ${tiles}`);
  const complete = Math.floor(tiles / size);
  const remainder = tiles % size;
  const completeRate = RULES.income.complete[size];
  if (completeRate === undefined) throw new RangeError(`Bảng 2 không có tiệm đủ cỡ ${size}`);
  let income = complete * completeRate;
  if (remainder > 0) {
    const partRate = RULES.income.incomplete[remainder];
    if (partRate === undefined) throw new RangeError(`Bảng 2 không có tiệm ${remainder} ô`);
    income += partRate;
  }
  return { complete, remainder, income };
}
