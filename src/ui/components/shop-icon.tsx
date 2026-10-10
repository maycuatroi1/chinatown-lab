/**
 * Shop types as pictograms: the icon alone, the icon with the name inline, the chip of a hand, a transfer of an
 * offer, and the key of every type. The drawings come from `model/shop-icons.ts`, names and sizes from the spec.
 * Every icon is an SVG with role img and the shop's name as its accessible name and tooltip.
 */
import { useState } from "preact/hooks";
import { SHOP_IDS } from "../../engine/board.ts";
import type { Transfer } from "../../engine/types.ts";
import { ICON_GRID, shopIcon } from "../model/shop-icons.ts";
import { shopName, shopSize, transferItem } from "../model/labels.ts";
import { isBoolean, readPref, writePref } from "../prefs.ts";

export interface ShopIconProps {
  readonly shop: string;
  /** Place and side in the user units of an enclosing SVG (the board); in HTML the stylesheet sizes the icon. */
  readonly x?: number;
  readonly y?: number;
  readonly size?: number;
}

export function ShopIcon({ shop, x, y, size }: ShopIconProps) {
  const name = shopName(shop);
  return (
    <svg
      class={size === undefined ? "shop-icon" : "shop-icon in-svg"}
      viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`}
      x={x}
      y={y}
      width={size}
      height={size}
      role="img"
      aria-label={name}
      focusable="false"
      data-shop={shop}
    >
      <title>{name}</title>
      {shopIcon(shop).parts.map((part, i) =>
        part.stroke === undefined ? (
          <path key={i} d={part.d} fill="currentColor" fill-rule={part.evenodd === true ? "evenodd" : undefined} />
        ) : (
          <path
            key={i}
            d={part.d}
            fill="none"
            stroke="currentColor"
            stroke-width={part.stroke}
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        ),
      )}
    </svg>
  );
}

/** Tooltip of a shop type: its name and the size of a complete shop. */
export function shopTitle(shop: string): string {
  const size = shopSize(shop);
  return size === null ? shopName(shop) : `${shopName(shop)} (tiệm đủ cỡ ${size} ô)`;
}

/**
 * The icon followed by the name, inside running text. The icon carries the name for assistive technology, so the
 * printed name, which repeats it for the eye, is hidden from it.
 */
export function ShopLabel({ shop }: { readonly shop: string }) {
  return (
    <span class="shop-label" title={shopTitle(shop)}>
      <ShopIcon shop={shop} />
      <span class="shop-label-name" aria-hidden="true">
        {shopName(shop)}
      </span>
    </span>
  );
}

/** A shop tile, or several of one type, as a chip: icon, name and count. */
export function ShopChip({ shop, count }: { readonly shop: string; readonly count?: number }) {
  return (
    <span class="shop-chip" title={shopTitle(shop)} data-shop={shop} data-count={count === undefined ? undefined : String(count)}>
      <ShopIcon shop={shop} />
      <span class="shop-chip-name" aria-hidden="true">
        {shopName(shop)}
      </span>
      {count !== undefined && count > 1 ? <span class="count">×{count}</span> : null}
    </span>
  );
}

/** One item of a transfer, without its parties: "lô 32", "2 ô" with the type's icon and name, "$20k". */
export function TransferItem({ transfer }: { readonly transfer: Transfer }) {
  if (transfer.kind !== "tile") return <>{transferItem(transfer)}</>;
  return (
    <span class="transfer-tile" data-shop={transfer.shop}>
      {transfer.count} ô <ShopLabel shop={transfer.shop} />
    </span>
  );
}

/** Items of one giver to one receiver, separated by commas. */
export function TransferItems({ transfers }: { readonly transfers: readonly Transfer[] }) {
  return (
    <>
      {transfers.map((t, i) => (
        <span key={i}>
          {i > 0 ? ", " : null}
          <TransferItem transfer={t} />
        </span>
      ))}
    </>
  );
}

const KEY_PREF = "shop-key-open";

/** The key under a board: the icon, name and complete size of every shop type of the spec. Remembers if open. */
export function ShopKey() {
  const [open, setOpen] = useState(() => readPref(KEY_PREF, false, isBoolean));
  return (
    <details
      class="shop-key"
      open={open}
      data-testid="shop-key"
      onToggle={(e) => {
        const now = e.currentTarget.open;
        setOpen(now);
        writePref(KEY_PREF, now);
      }}
    >
      <summary>Biểu tượng {SHOP_IDS.length} loại tiệm</summary>
      <ul class="shop-key-list">
        {SHOP_IDS.map((id) => (
          <li key={id} data-shop={id}>
            <ShopIcon shop={id} />
            <span aria-hidden="true">{shopName(id)}</span>
            <span class="muted">cỡ {shopSize(id)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
