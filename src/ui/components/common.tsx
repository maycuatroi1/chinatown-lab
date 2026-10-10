/**
 * Small pieces shared by the panels: a seat with its colour, a list of lots, an exact number with its approximation.
 * Shop tiles are in shop-icon.tsx.
 */
import { seatLabel } from "../model/labels.ts";

/** CSS class that sets `--seat` to the colour token of a seat; seats past the palette fall back to a neutral. */
export function seatClass(seat: number | null): string {
  return seat === null ? "seat-none" : `seat-${seat}`;
}

/**
 * A seat's swatch and name, then the bot's name, which goes to a line of its own when the column is too narrow for
 * both; the swatch never parts from the name.
 */
export function SeatTag({ seat, bot }: { readonly seat: number; readonly bot?: string | undefined }) {
  return (
    <span class={`seat-tag ${seatClass(seat)}`}>
      <span class="seat-name">
        <span class="swatch" aria-hidden="true" />
        {seatLabel(seat)}
      </span>
      {bot === undefined ? null : <span class="bot">{bot}</span>}
    </span>
  );
}

export function LotList({ lots }: { readonly lots: readonly number[] }) {
  if (lots.length === 0) return <span class="muted">không có</span>;
  return <span class="lot-list">{lots.join(", ")}</span>;
}

const APPROX = " (≈ ";

/**
 * A number as `numberText` writes it ("37/3 (≈ 12,33)", maybe signed): the exact value and the approximation each
 * stay on one line, and a narrow table column puts the approximation under the exact value. Same text either way.
 */
export function NumberText({ text }: { readonly text: string }) {
  const at = text.indexOf(APPROX);
  if (at < 0) return <>{text}</>;
  return (
    <span class="number-text">
      <span>{text.slice(0, at)}</span> <span>{text.slice(at + 1)}</span>
    </span>
  );
}
