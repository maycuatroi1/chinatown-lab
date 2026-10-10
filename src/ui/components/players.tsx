/**
 * The seats at the current frame: money, tiles in hand, lots, income. Money is secret at the table, so the
 * viewer picks a seat to watch from and can hide the money of everyone else.
 */
import { moneyLabel, seatLabel } from "../model/labels.ts";
import type { SeatView } from "../model/timeline.ts";
import { SeatTag, seatClass } from "./common.tsx";
import { ShopChip } from "./shop-icon.tsx";

export interface PlayersProps {
  readonly views: readonly SeatView[];
  readonly perspective: number;
  readonly hideOthers: boolean;
  readonly deck: number;
  readonly bag: number;
  readonly onPerspective: (seat: number) => void;
  readonly onToggleHide: () => void;
}

export function Players({ views, perspective, hideOthers, deck, bag, onPerspective, onToggleHide }: PlayersProps) {
  return (
    <section class="panel players" aria-labelledby="players-title">
      <div class="panel-head">
        <h2 id="players-title">Người chơi</h2>
        <div class="panel-controls">
          <label class="inline">
            Góc nhìn
            <select
              value={String(perspective)}
              data-testid="perspective"
              onChange={(e) => onPerspective(Number(e.currentTarget.value))}
            >
              {views.map((v) => (
                <option key={v.seat} value={String(v.seat)}>
                  {seatLabel(v.seat)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            class="toggle"
            aria-pressed={!hideOthers}
            data-testid="toggle-money"
            onClick={onToggleHide}
          >
            {hideOthers ? "Hiện tiền người khác" : "Ẩn tiền người khác"}
          </button>
        </div>
      </div>
      <ul class="seat-list">
        {views.map((v) => {
          const hidden = hideOthers && v.seat !== perspective;
          return (
            <li key={v.seat} class={`seat-card ${seatClass(v.seat)}`} data-seat={v.seat}>
              <div class="seat-top">
                <SeatTag seat={v.seat} bot={v.bot} />
                {v.seat === perspective ? <span class="badge">góc nhìn</span> : null}
                <span
                  class={hidden ? "money hidden" : "money"}
                  data-testid={`money-${v.seat}`}
                  data-value={hidden ? "" : String(v.money)}
                  title={hidden ? "Tiền của người khác đang ẩn" : undefined}
                >
                  {hidden ? "?" : moneyLabel(v.money)}
                </span>
              </div>
              <div class="seat-hand">
                {v.hand.length === 0 ? (
                  <span class="muted">Không có ô trên tay</span>
                ) : (
                  v.hand.map((h) => <ShopChip key={h.shop} shop={h.shop} count={h.count} />)
                )}
              </div>
              <div class="seat-stats">
                <span>
                  {v.lots} lô: {v.builtLots} có ô, {v.emptyLots} trống
                </span>
                <span>
                  Thu nhập năm này: {v.incomeThisYear === null ? "chưa tính" : moneyLabel(v.incomeThisYear)}
                </span>
                <span>Tổng thu nhập: {moneyLabel(v.incomeTotal)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <p class="muted small">
        Chồng thẻ lô còn {deck} thẻ, túi còn {bag} ô.
      </p>
    </section>
  );
}
