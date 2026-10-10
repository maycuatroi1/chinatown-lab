/**
 * Small pieces shared by the panels: a seat with its colour, a list of lots. Shop tiles are in shop-icon.tsx.
 */
import { seatLabel } from "../model/labels.ts";

/** CSS class that sets `--seat` to the colour token of a seat; seats past the palette fall back to a neutral. */
export function seatClass(seat: number | null): string {
  return seat === null ? "seat-none" : `seat-${seat}`;
}

export function SeatTag({ seat, bot }: { readonly seat: number; readonly bot?: string | undefined }) {
  return (
    <span class={`seat-tag ${seatClass(seat)}`}>
      <span class="swatch" aria-hidden="true" />
      {seatLabel(seat)}
      {bot === undefined ? null : <span class="bot">{bot}</span>}
    </span>
  );
}

export function LotList({ lots }: { readonly lots: readonly number[] }) {
  if (lots.length === 0) return <span class="muted">không có</span>;
  return <span class="lot-list">{lots.join(", ")}</span>;
}
