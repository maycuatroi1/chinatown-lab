/**
 * The board: the districts of rules.json, each lot drawn where its grid puts it. A lot takes its owner's colour;
 * a shop tile on it shows the type's icon, tiles of one shop are joined, and a shop with at least one complete
 * part is filled with the complete colour. Lots that changed in the current phase get a dashed ring.
 */
import { Fragment, type ComponentChildren } from "preact";
import { RULES, type District } from "../../rules/index.ts";
import { districtOf } from "../../engine/board.ts";
import type { Shop } from "../../engine/shops.ts";
import type { ReplaySnapshot } from "../../replay/schema.ts";
import { moneyLabel, seatLabel, shopName, shopSize } from "../model/labels.ts";
import { seatClass } from "./common.tsx";
import { ShopIcon, ShopLabel } from "./shop-icon.tsx";

const CELL = 48;
const PAD = 2;
const COLS = Math.max(...RULES.board.districts.map((d) => Math.max(...d.grid.map((row) => row.length))));
const ROWS = Math.max(...RULES.board.districts.map((d) => d.grid.length));
/** Tile inside a cell. */
const TILE = { x: 7, y: 14, w: 34, h: 28 } as const;
/** Side of the shop icon, centred on the tile. */
const ICON = 24;

/** What the board draws: owner and tile of every lot, index lot - 1. */
export type BoardState = Pick<ReplaySnapshot, "owner" | "shop">;

export interface BoardProps {
  readonly state: BoardState;
  readonly shops: readonly Shop[];
  readonly changed: ReadonlySet<number>;
  /** Lots drawn with the highlight ring: the selected lot's shop, or a shop picked in the income table. */
  readonly highlight: ReadonlySet<number>;
  readonly selectedLot: number | null;
  readonly onSelectLot: (lot: number | null) => void;
}

export function Board(props: BoardProps) {
  const shopOfLot = new Map<number, Shop>();
  for (const s of props.shops) for (const lot of s.lots) shopOfLot.set(lot, s);
  return (
    <div class="board" data-testid="board">
      {RULES.board.districts.map((d) => (
        <DistrictView key={d.id} district={d} shopOfLot={shopOfLot} {...props} />
      ))}
    </div>
  );
}

interface DistrictProps extends BoardProps {
  readonly district: District;
  readonly shopOfLot: ReadonlyMap<number, Shop>;
}

function DistrictView({ district, shopOfLot, state, changed, highlight, selectedLot, onSelectLot }: DistrictProps) {
  const grid = district.grid;
  const cols = Math.max(...grid.map((row) => row.length));
  const x0 = PAD + ((COLS - cols) * CELL) / 2;
  const width = COLS * CELL + 2 * PAD;
  const height = ROWS * CELL + 2 * PAD;
  const at = (r: number, c: number) => ({ x: x0 + c * CELL, y: PAD + r * CELL });

  // Three layers: lot backgrounds (which take the clicks), the joins between tiles of one shop, then the tiles and
  // rings on top, so a join's ends hide under the tiles it connects.
  const cells = [];
  const joins = [];
  const tops = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] as readonly number[];
    for (let c = 0; c < row.length; c++) {
      const lot = row[c] as number;
      if (lot === 0) continue;
      const { x, y } = at(r, c);
      const owner = state.owner[lot - 1] ?? null;
      const shop = state.shop[lot - 1] ?? null;
      const group = shopOfLot.get(lot);
      const complete = group !== undefined && group.complete > 0;
      const label =
        `Lô ${lot}` +
        (owner === null ? ", chưa ai giữ" : `, ${seatLabel(owner)}`) +
        (shop === null ? "" : `, ô ${shopName(shop)}`) +
        (group === undefined ? "" : `, tiệm ${group.lots.length}/${shopSize(group.shop) ?? "?"} ô, ${moneyLabel(group.income)} mỗi năm`);
      const classes = [
        "lot",
        seatClass(owner),
        owner === null ? "unowned" : "owned",
        changed.has(lot) ? "changed" : "",
        highlight.has(lot) ? "highlight" : "",
        selectedLot === lot ? "selected" : "",
      ].filter((k) => k !== "");
      cells.push(
        <g
          key={lot}
          class={classes.join(" ")}
          data-lot={lot}
          data-owner={owner ?? ""}
          data-shop={shop ?? ""}
          onClick={() => onSelectLot(selectedLot === lot ? null : lot)}
        >
          <title>{label}</title>
          <rect class="lot-bg" x={x + 1.5} y={y + 1.5} width={CELL - 3} height={CELL - 3} rx={5} />
          <text class="lot-num" x={x + 5} y={y + 11}>
            {lot}
          </text>
        </g>,
      );
      tops.push(
        <g key={lot} class={classes.join(" ")} aria-hidden="true">
          {shop === null ? null : (
            <g class={complete ? "tile complete" : "tile"} data-tile={lot}>
              <rect x={x + TILE.x} y={y + TILE.y} width={TILE.w} height={TILE.h} rx={4} />
              <ShopIcon shop={shop} x={x + TILE.x + (TILE.w - ICON) / 2} y={y + TILE.y + (TILE.h - ICON) / 2} size={ICON} />
            </g>
          )}
          <rect class="lot-ring" x={x + 1.5} y={y + 1.5} width={CELL - 3} height={CELL - 3} rx={5} />
        </g>,
      );
      if (group === undefined) continue;
      // Join this tile to the next tile of the same shop to the right and below.
      for (const [dr, dc] of [
        [0, 1],
        [1, 0],
      ] as const) {
        const next = grid[r + dr]?.[c + dc] ?? 0;
        if (next === 0 || shopOfLot.get(next) !== group) continue;
        const cls = `${complete ? "join complete" : "join"} ${seatClass(owner)}`;
        joins.push(
          dc === 1 ? (
            <rect key={`${lot}-${next}`} class={cls} x={x + TILE.x + TILE.w - 4} y={y + TILE.y + 7} width={CELL - TILE.w + 8} height={TILE.h - 14} />
          ) : (
            <rect key={`${lot}-${next}`} class={cls} x={x + TILE.x + 10} y={y + TILE.y + TILE.h - 4} width={TILE.w - 20} height={CELL - TILE.h + 8} />
          ),
        );
      }
    }
  }

  return (
    <figure class="district" data-district={district.id}>
      <figcaption>Khu {district.id}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Khu ${district.id}`}>
        {cells}
        <g class="joins" aria-hidden="true">
          {joins}
        </g>
        {tops}
      </svg>
    </figure>
  );
}

/** One line about the selected lot: owner, tile, and the shop it is part of. */
export function LotInspector({
  lot,
  state,
  shops,
  changed,
}: {
  readonly lot: number | null;
  readonly state: BoardState;
  readonly shops: readonly Shop[];
  readonly changed: ReadonlySet<number>;
}) {
  if (lot === null) {
    return <p class="inspector muted">Bấm vào một lô để xem chủ, ô và tiệm của nó.</p>;
  }
  const owner = state.owner[lot - 1] ?? null;
  const shop = state.shop[lot - 1] ?? null;
  const group = shops.find((s) => s.lots.includes(lot));
  const parts: ComponentChildren[] = [`Lô ${lot} (khu ${districtOf(lot)})`];
  parts.push(owner === null ? "chưa ai giữ" : `của ${seatLabel(owner)}`);
  if (shop !== null)
    parts.push(
      <span class="inspector-shop" data-shop={shop}>
        ô <ShopLabel shop={shop} />
      </span>,
    );
  else if (owner !== null) parts.push("chưa có ô");
  if (group !== undefined) {
    const size = shopSize(group.shop) ?? 0;
    const split =
      group.complete === 0
        ? `chưa đủ cỡ ${size}`
        : `${group.complete} tiệm đủ cỡ${group.remainder > 0 ? ` và ${group.remainder} ô dư` : ""}`;
    parts.push(`tiệm ${group.lots.length} ô (${split}), ${moneyLabel(group.income)} mỗi năm`);
  }
  if (changed.has(lot)) parts.push("đổi trong pha này");
  return (
    <p class="inspector" data-testid="inspector">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? "; " : null}
          {part}
        </Fragment>
      ))}
      .
    </p>
  );
}
