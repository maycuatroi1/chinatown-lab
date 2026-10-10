/**
 * What happened in the current phase: the cards dealt and kept, the tiles drawn, the offers, the placements, the
 * income. Cards a seat was dealt and did not keep are hidden information, shown only for the seat watched from
 * when the money of the others is hidden too.
 */
import { LOT_COUNT, SHOP_TYPES } from "../../engine/board.ts";
import type { Replay } from "../../replay/schema.ts";
import { RULES } from "../../rules/index.ts";
import { endValuesText, moneyLabel, seatLabel, yearLabel } from "../model/labels.ts";
import {
  handCounts,
  isFinal,
  type DealEvent,
  type DrawEvent,
  type Frame,
  type IncomeEvent,
  type KeepEvent,
  type PlaceEvent,
  type TradeEvent,
} from "../model/timeline.ts";
import { LotList, SeatTag } from "./common.tsx";
import { ShopChip, ShopLabel } from "./shop-icon.tsx";
import { TradeList, tradeSummary } from "./trades.tsx";

export interface PhaseProps {
  readonly replay: Replay;
  readonly frames: readonly Frame[];
  readonly frame: Frame;
  readonly perspective: number;
  readonly hideOthers: boolean;
}

export function PhasePanel({ replay, frames, frame, perspective, hideOthers }: PhaseProps) {
  const seats = replay.seats.map((s, seat) => ({ seat, bot: s.bot }));
  const ofType = <T extends Frame["events"][number]["type"]>(type: T) =>
    frame.events.filter((e) => e.type === type) as Extract<Frame["events"][number], { type: T }>[];

  switch (frame.phase) {
    case "start":
      return (
        <div class="phase-events">
          <p>
            Ván {replay.config.players} người, seed {replay.config.seed}, tối đa {replay.config.trade.max_rounds} vòng
            giao dịch mỗi năm, offer tối đa {replay.config.trade.max_parties} bên.
          </p>
          <p>
            Mỗi người bắt đầu với {moneyLabel(RULES.startingMoney)}. Chồng có {LOT_COUNT} thẻ lô, túi có{" "}
            {SHOP_TYPES.reduce((n, t) => n + t.copies, 0)} ô cửa hàng.
          </p>
        </div>
      );
    case "deal_building_cards": {
      const deal = ofType("deal")[0] as DealEvent | undefined;
      const keeps = ofType("keep") as KeepEvent[];
      return (
        <ul class="phase-events seat-rows">
          {seats.map(({ seat, bot }) => {
            const dealt = deal?.hands[seat] ?? [];
            const kept = keeps.find((k) => k.seat === seat)?.kept ?? [];
            const visible = !hideOthers || seat === perspective;
            return (
              <li key={seat}>
                <SeatTag seat={seat} bot={bot} />
                <div>
                  Nhận {dealt.length} thẻ{visible ? ": " : " (thẻ bỏ là thông tin ẩn)"}
                  {visible ? <LotList lots={dealt} /> : null}
                </div>
                <div>
                  Giữ {kept.length}: <LotList lots={kept} />
                </div>
              </li>
            );
          })}
        </ul>
      );
    }
    case "draw_shop_tiles": {
      const draw = ofType("draw")[0] as DrawEvent | undefined;
      return (
        <ul class="phase-events seat-rows">
          {seats.map(({ seat, bot }) => {
            const tiles = draw?.tiles[seat] ?? [];
            return (
              <li key={seat}>
                <SeatTag seat={seat} bot={bot} />
                <div class="chips">
                  Rút {tiles.length} ô:{" "}
                  {handCounts(tiles).map((h) => (
                    <ShopChip key={h.shop} shop={h.shop} count={h.count} />
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      );
    }
    case "trade": {
      const trades = frame.events.filter((e): e is TradeEvent => e.type === "offer" || e.type === "pass");
      return (
        <div class="phase-events">
          <p class="muted">{tradeSummary(trades)}.</p>
          <TradeList events={trades} showYear={false} />
        </div>
      );
    }
    case "place_shop_tiles": {
      const places = ofType("place") as PlaceEvent[];
      return (
        <ul class="phase-events seat-rows">
          {seats.map(({ seat, bot }) => {
            const placements = places.find((p) => p.seat === seat)?.placements ?? [];
            return (
              <li key={seat}>
                <SeatTag seat={seat} bot={bot} />
                <div>
                  {placements.length === 0
                    ? "Không đặt ô nào."
                    : placements.map((p, i) => (
                        <span key={p.lot} class="placement">
                          {i > 0 ? "; " : null}lô {p.lot}: <ShopLabel shop={p.shop} />
                        </span>
                      ))}
                </div>
              </li>
            );
          })}
        </ul>
      );
    }
    case "earn_income": {
      const income = ofType("income")[0] as IncomeEvent | undefined;
      return (
        <div class="phase-events">
          <ul class="seat-rows">
            {seats.map(({ seat, bot }) => {
              const shops = income?.shops.filter((s) => s.owner === seat) ?? [];
              return (
                <li key={seat}>
                  <SeatTag seat={seat} bot={bot} />
                  <div>
                    {moneyLabel(income?.totals[seat] ?? 0)} từ {shops.length} tiệm
                  </div>
                </li>
              );
            })}
          </ul>
          <p class="muted small">Chi tiết từng tiệm ở thẻ Thu nhập.</p>
        </div>
      );
    }
    case "advance_year":
      return (
        <div class="phase-events">
          <p>
            {isFinal(frames, frame)
              ? `Hết năm ${yearLabel(frame.year)}, hết ván. ${endValuesText()}.`
              : `Hết năm ${yearLabel(frame.year)}. Năm sau chia thẻ lô mới.`}
          </p>
          <p class="muted small">
            {seats
              .map(({ seat }) => `${seatLabel(seat)}: ${(frame.state.hands[seat] ?? []).length} ô trên tay`)
              .join("; ")}
            .
          </p>
        </div>
      );
  }
}
