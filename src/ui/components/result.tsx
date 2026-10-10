/**
 * The final standings of the replay, shown on the last frame: place, score (money at the end plus the spec value
 * of unplaced tiles and empty lots) and tiles on the board, which break ties.
 */
import type { Replay } from "../../replay/schema.ts";
import { endValuesText, moneyLabel, seatLabel } from "../model/labels.ts";
import { SeatTag, seatClass } from "./common.tsx";

export function ResultCard({ replay }: { readonly replay: Replay }) {
  const { result } = replay;
  const order = replay.seats
    .map((s, seat) => ({ seat, bot: s.bot, rank: result.rank[seat] ?? 0 }))
    .sort((a, b) => a.rank - b.rank || a.seat - b.seat);
  const winners = result.winners.map(seatLabel).join(", ");
  return (
    <section class="panel result" aria-labelledby="result-title" data-testid="result">
      <h2 id="result-title">Kết quả ván</h2>
      <p>
        {result.winners.length > 1 ? `Hoà, cùng thắng: ${winners}.` : `${winners} thắng.`} Điểm là tiền cuối ván;{" "}
        {endValuesText().toLowerCase()}. Hoà điểm thì ai nhiều ô trên bàn hơn xếp trên.
      </p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Hạng</th>
              <th scope="col">Ghế</th>
              <th scope="col" class="num">
                Điểm
              </th>
              <th scope="col" class="num">
                Tiền
              </th>
              <th scope="col" class="num">
                Ô trên bàn
              </th>
            </tr>
          </thead>
          <tbody>
            {order.map(({ seat, bot, rank }) => (
              <tr key={seat} class={`${seatClass(seat)}${rank === 1 ? " winner" : ""}`} data-seat={seat}>
                <td>{rank}</td>
                <td>
                  <SeatTag seat={seat} bot={bot} />
                </td>
                <td class="num" data-testid={`score-${seat}`} data-value={String(result.score[seat] ?? 0)}>
                  {moneyLabel(result.score[seat] ?? 0)}
                </td>
                <td class="num">{moneyLabel(result.money[seat] ?? 0)}</td>
                <td class="num">{result.tiles_on_board[seat] ?? 0}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
