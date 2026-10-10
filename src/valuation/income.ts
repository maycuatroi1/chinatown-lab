/**
 * Income arithmetic of the valuation module: what a shop pays, what one more tile or a joining lot adds, how many
 * incomes are left, and the totals of a game. Every value comes from `RULES` (Table 1 and Table 2 of the spec);
 * the closed form I(n, s) = floor(n/s)(30s - 40) + f(n mod s) of chien-thuat-thuong-luong.md is what Table 2 pays
 * (Lean `I_khop_luat`), so the code reads the table instead of writing the formula. Browser-safe: no Node API.
 */
import { RULES } from "../rules/index.ts";
import { ALL_LOTS, districtOf, neighboursOf, SHOP_TYPES, shopIncome } from "../engine/board.ts";
import type { GamePhase } from "../engine/observation.ts";

/** Yearly income I(n, s) of one connected shop of `tiles` same-owner tiles of a type of size `size`. */
export function shopYearIncome(tiles: number, size: number): number {
  return shopIncome(tiles, size).income;
}

/** Income the k-th tile of a shop adds each year: I(k, s) - I(k - 1, s) (Lean `bang_bien`). */
export function tileStep(k: number, size: number): number {
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`ô thứ k cần k nguyên dương, nhận ${k}`);
  return shopYearIncome(k, size) - shopYearIncome(k - 1, size);
}

/**
 * Income a tile adds each year when it lands on a lot next to separate same-owner shops of `clusters` tiles each:
 * I(sum + 1, s) - sum of I(cluster, s). No cluster is a lone tile; one cluster is `tileStep`; two clusters is the
 * lot that joins two shops (rulebook: Factory 2 and 1 joined by lot 55 adds 30).
 */
export function joinGain(clusters: readonly number[], size: number): number {
  let tiles = 1;
  let before = 0;
  for (const c of clusters) {
    tiles += c;
    before += shopYearIncome(c, size);
  }
  return shopYearIncome(tiles, size) - before;
}

/**
 * R: incomes still to be paid from a moment of year `year` in `phase`, this year's included when its earn_income
 * phase is still ahead (trades happen before income, Lean `tong_con_lai`). Year 3 in the trade phase gives 4.
 */
export function remainingIncomes(year: number, phase: GamePhase = "trade"): number {
  const last = RULES.endOfGame.afterYear;
  if (phase === "over") return 0;
  if (phase === "setup") return last;
  const incomeAt = RULES.phases.indexOf("earn_income");
  const at = RULES.phases.indexOf(phase);
  const thisYear = incomeAt >= 0 && at >= 0 && at < incomeAt ? 1 : 0;
  return Math.max(0, last - year + thisYear);
}

/** Tiles each seat draws in `year` (Table 1). */
export function tilesDrawnIn(players: number, year: number): number {
  const row = RULES.dealTable[players]?.[year - 1];
  if (row === undefined) throw new RangeError(`Bảng 1 không có dòng cho ${players} người, năm ${year}`);
  return row.tiles;
}

export interface GameTotals {
  /** Shop tiles in the game. */
  readonly totalTiles: number;
  /** Building lots all seats keep over a game, by player count (Lean `tong_lo_giu`). */
  readonly lotsKept: Readonly<Record<number, number>>;
  /** Shop tiles all seats draw over a game, by player count (Lean `tong_o_rut`). */
  readonly tilesDrawn: Readonly<Record<number, number>>;
}

/** Totals of a whole game from Table 1 and the shop types. */
export function gameTotals(): GameTotals {
  const lotsKept: Record<number, number> = {};
  const tilesDrawn: Record<number, number> = {};
  for (const [key, rows] of Object.entries(RULES.dealTable)) {
    const n = Number(key);
    lotsKept[n] = n * rows.reduce((a, r) => a + r.kept, 0);
    tilesDrawn[n] = n * rows.reduce((a, r) => a + r.tiles, 0);
  }
  return {
    totalTiles: SHOP_TYPES.reduce((a, t) => a + t.copies, 0),
    lotsKept,
    tilesDrawn,
  };
}

export interface BoardFacts {
  /** Lots in each district, in spec order (Lean `so_lo_moi_khu`). */
  readonly lotsPerDistrict: readonly number[];
  /** Pairs of adjacent lots (Lean `so_canh`). */
  readonly adjacentPairs: number;
  /** Lots by number of neighbours. */
  readonly degreeCounts: Readonly<Record<number, number>>;
  /** Lots with four neighbours, ascending (Lean `lo_bon_lang_gieng`). */
  readonly lotsWithFourNeighbours: readonly number[];
}

/** Facts of the board the valuation relies on: which lots can join into one shop. */
export function boardFacts(): BoardFacts {
  const degreeCounts: Record<number, number> = {};
  let ends = 0;
  for (const lot of ALL_LOTS) {
    const d = neighboursOf(lot).length;
    ends += d;
    degreeCounts[d] = (degreeCounts[d] ?? 0) + 1;
  }
  return {
    lotsPerDistrict: RULES.board.districts.map((d) => ALL_LOTS.filter((lot) => districtOf(lot) === d.id).length),
    adjacentPairs: ends / 2,
    degreeCounts,
    lotsWithFourNeighbours: ALL_LOTS.filter((lot) => neighboursOf(lot).length === 4),
  };
}
