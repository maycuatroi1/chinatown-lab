/**
 * Text the visualizer shows for rule values: phases, years, seats, shop types, money, exact numbers and transfers.
 * Shop types are drawn as icons (`shop-icons.ts`); their names here are the accessible names and tooltips.
 * Rule values come from `RULES`; only the Vietnamese wording lives here. Pure: no DOM, so Node tests cover it.
 */
import { RULES, type Phase } from "../../rules/index.ts";
import { shopIndex, shopType, type ShopId } from "../../engine/board.ts";
import type { Transfer } from "../../engine/types.ts";
import type { Rational } from "../../valuation/rational.ts";

/** Phases as the visualizer names them. A Record over `Phase`, so a phase added to the spec fails typecheck here. */
export const PHASE_LABELS: Readonly<Record<Phase, string>> = Object.freeze({
  deal_building_cards: "Chia thẻ lô",
  draw_shop_tiles: "Rút ô cửa hàng",
  trade: "Giao dịch",
  place_shop_tiles: "Đặt ô",
  earn_income: "Thu nhập",
  advance_year: "Sang năm",
});

export function phaseLabel(phase: Phase | "start"): string {
  return phase === "start" ? "Trước khi chia" : PHASE_LABELS[phase];
}

/** Calendar year of game year `year` (1-based), as printed on the board. */
export function yearLabel(year: number): string {
  const label = RULES.years.labels[year - 1];
  return label === undefined ? `năm ${year}` : String(label);
}

/** Seats are numbered from 0, as in the replay, the engine messages and npm run sim. */
export function seatLabel(seat: number): string {
  return `Ghế ${seat}`;
}

/** Money in the spec unit (thousand dollars). */
export function moneyLabel(amount: number): string {
  return `$${amount}k`;
}

/** An exact value as the pages write it: "80", or "280/3 (≈ 93,33)" for a fraction. */
export function numberText(value: Rational): string {
  if (value.isInteger()) return value.toString();
  return `${value.toString()} (≈ ${value.toNumber().toFixed(2).replace(".", ",")})`;
}

/** What unplaced tiles and empty lots are worth at the end of the game, by the spec. */
export function endValuesText(): string {
  const { unplacedTilesValue: tile, emptyLotsValue: lot } = RULES.endOfGame;
  if (tile === 0 && lot === 0) return "Ô còn trên tay và lô trống không được tính tiền";
  return `Mỗi ô còn trên tay tính ${moneyLabel(tile)}, mỗi lô trống tính ${moneyLabel(lot)}`;
}

export function shopName(id: ShopId): string {
  return shopIndex(id) < 0 ? id : shopType(id).name;
}

export function shopSize(id: ShopId): number | null {
  return shopIndex(id) < 0 ? null : shopType(id).size;
}

/** One item of a transfer, without its parties: "lô 32", "2 ô Photo", "$20k". */
export function transferItem(t: Transfer): string {
  switch (t.kind) {
    case "lot":
      return `lô ${t.lot}`;
    case "tile":
      return `${t.count} ô ${shopName(t.shop)}`;
    case "money":
      return moneyLabel(t.amount);
  }
}

export interface TransferGroup {
  readonly from: number;
  readonly to: number;
  /** The transfers of the pair, in offer order; the UI draws tiles with their icons. */
  readonly transfers: readonly Transfer[];
}

/** The transfers of an offer grouped by giver and receiver, in the order each pair first appears. */
export function groupTransfers(transfers: readonly Transfer[]): TransferGroup[] {
  const groups: { from: number; to: number; transfers: Transfer[] }[] = [];
  for (const t of transfers) {
    let group = groups.find((g) => g.from === t.from && g.to === t.to);
    if (group === undefined) {
      group = { from: t.from, to: t.to, transfers: [] };
      groups.push(group);
    }
    group.transfers.push(t);
  }
  return groups;
}
