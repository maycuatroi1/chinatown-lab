/**
 * Income: every shop and what it paid in the frame's year (or, before that year is paid, what it would pay now),
 * and each seat's income by year so far, with years as rows so the table fits 390 px for five seats. Picking a
 * shop highlights its lots on the board.
 */
import type { Replay } from "../../replay/schema.ts";
import { moneyLabel, seatLabel, shopSize, yearLabel } from "../model/labels.ts";
import { incomesUpTo, type Frame } from "../model/timeline.ts";
import { SeatTag, seatClass } from "./common.tsx";
import { ShopChip } from "./shop-icon.tsx";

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
                        <td class="shop-split">{split}</td>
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
                <th scope="col">Năm</th>
                {Array.from({ length: players }, (_, seat) => (
                  <th key={seat} scope="col" class={`num ${seatClass(seat)}`}>
                    <span class="swatch inline-swatch" aria-hidden="true" />
                    <span class="nowrap">{seatLabel(seat)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {incomes.map((e) => (
                <tr key={e.year}>
                  <th scope="row">{yearLabel(e.year)}</th>
                  {Array.from({ length: players }, (_, seat) => (
                    <td key={seat} class="num">
                      {moneyLabel(e.totals[seat] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr class="total">
                <th scope="row">Tổng</th>
                {Array.from({ length: players }, (_, seat) => (
                  <td key={seat} class="num">
                    {moneyLabel(incomes.reduce((sum, e) => sum + (e.totals[seat] ?? 0), 0))}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
