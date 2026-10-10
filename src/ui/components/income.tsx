/**
 * Income: every shop and what it paid in the frame's year (or, before that year is paid, what it would pay now),
 * and each seat's income by year so far. Picking a shop highlights its lots on the board.
 */
import type { Replay } from "../../replay/schema.ts";
import { moneyLabel, seatLabel, shopSize, yearLabel } from "../model/labels.ts";
import { incomesUpTo, type Frame } from "../model/timeline.ts";
import { SeatTag, ShopChip, seatClass } from "./common.tsx";

export interface ShopRow {
  readonly owner: number;
  readonly shop: string;
  readonly lots: readonly number[];
  readonly complete: number;
  readonly remainder: number;
  readonly income: number;
}

/** Key of a shop on the board at one moment: its owner and smallest lot. */
export function shopKey(row: { readonly owner: number; readonly lots: readonly number[] }): string {
  return `${row.owner}:${row.lots[0] ?? 0}`;
}

export interface IncomeProps {
  readonly replay: Replay;
  readonly frame: Frame;
  /** Shops on the board at this frame, for the projection before the year is paid. */
  readonly shopsNow: readonly ShopRow[];
  readonly selected: string | null;
  readonly onSelect: (row: ShopRow | null) => void;
}

export function IncomePanel({ replay, frame, shopsNow, selected, onSelect }: IncomeProps) {
  const incomes = incomesUpTo(replay, frame);
  const paid = incomes.find((e) => e.year === frame.year);
  // Each seat's shops, best paying first.
  const rows: readonly ShopRow[] = [...(paid?.shops ?? shopsNow)].sort(
    (a, b) => a.owner - b.owner || b.income - a.income || (a.lots[0] ?? 0) - (b.lots[0] ?? 0),
  );
  const players = replay.config.players;
  const projected = paid === undefined;

  return (
    <div class="income">
      {frame.year === 0 ? (
        <p class="muted">Chưa có tiệm nào: ván chưa bắt đầu.</p>
      ) : (
        <>
          <h3>
            {projected
              ? `${yearLabel(frame.year)}: chưa tính thu nhập, dự kiến nếu tính lúc này`
              : `Thu nhập từng tiệm năm ${yearLabel(frame.year)}`}
          </h3>
          {rows.length === 0 ? (
            <p class="muted">Chưa có ô nào trên bàn.</p>
          ) : (
            <div class="table-wrap">
              <table class="shops" data-testid="shop-table">
                <thead>
                  <tr>
                    <th scope="col">Ghế</th>
                    <th scope="col">Tiệm</th>
                    <th scope="col">Ô</th>
                    <th scope="col">Lô</th>
                    <th scope="col" class="num">
                      Thu nhập
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const key = shopKey(row);
                    const size = shopSize(row.shop);
                    const split =
                      row.complete === 0
                        ? `${row.lots.length}/${size ?? "?"}`
                        : `${row.lots.length}: ${row.complete} đủ${row.remainder > 0 ? ` + ${row.remainder}` : ""}`;
                    return (
                      <tr
                        key={key}
                        class={`${seatClass(row.owner)}${selected === key ? " selected" : ""}`}
                        onClick={() => onSelect(selected === key ? null : row)}
                      >
                        <td>
                          <SeatTag seat={row.owner} />
                        </td>
                        <td>
                          <ShopChip shop={row.shop} />
                        </td>
                        <td>{split}</td>
                        <td class="lots">{row.lots.join(", ")}</td>
                        <td class="num">{moneyLabel(row.income)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <h3>Thu nhập theo năm</h3>
      {incomes.length === 0 ? (
        <p class="muted">Chưa năm nào được tính thu nhập.</p>
      ) : (
        <div class="table-wrap">
          <table class="by-year" data-testid="income-by-year">
            <thead>
              <tr>
                <th scope="col">Ghế</th>
                {incomes.map((e) => (
                  <th key={e.year} scope="col" class="num">
                    {yearLabel(e.year)}
                  </th>
                ))}
                <th scope="col" class="num">
                  Tổng
                </th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: players }, (_, seat) => (
                <tr key={seat} class={seatClass(seat)}>
                  <th scope="row">{seatLabel(seat)}</th>
                  {incomes.map((e) => (
                    <td key={e.year} class="num">
                      {moneyLabel(e.totals[seat] ?? 0)}
                    </td>
                  ))}
                  <td class="num">{moneyLabel(incomes.reduce((sum, e) => sum + (e.totals[seat] ?? 0), 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
