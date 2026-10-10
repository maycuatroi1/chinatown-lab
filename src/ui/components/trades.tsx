/**
 * The trade log: every offer with what each party gives, the answers and whether it went through; passes of one
 * round are folded into one line.
 */
import { groupTransfers, seatLabel, yearLabel } from "../model/labels.ts";
import type { OfferEvent, PassEvent, TradeEvent } from "../model/timeline.ts";
import { SeatTag } from "./common.tsx";
import { TransferItems } from "./shop-icon.tsx";

type Row =
  | { readonly kind: "offer"; readonly event: OfferEvent }
  | { readonly kind: "passes"; readonly year: number; readonly round: number; readonly seats: number[] };

function rowsOf(events: readonly TradeEvent[]): Row[] {
  const rows: Row[] = [];
  for (const e of events) {
    if (e.type === "offer") {
      rows.push({ kind: "offer", event: e });
      continue;
    }
    const last = rows[rows.length - 1];
    const pass = e as PassEvent;
    if (last !== undefined && last.kind === "passes" && last.year === pass.year && last.round === pass.round) {
      last.seats.push(pass.seat);
    } else {
      rows.push({ kind: "passes", year: pass.year, round: pass.round, seats: [pass.seat] });
    }
  }
  return rows;
}

export function tradeSummary(events: readonly TradeEvent[]): string {
  const offers = events.filter((e): e is OfferEvent => e.type === "offer");
  const accepted = offers.filter((e) => e.accepted).length;
  const passes = events.length - offers.length;
  return `${offers.length} offer, ${accepted} thành, ${passes} lượt bỏ qua`;
}

export function TradeList({ events, showYear }: { readonly events: readonly TradeEvent[]; readonly showYear: boolean }) {
  if (events.length === 0) return <p class="muted">Chưa có offer nào.</p>;
  return (
    <ol class="trade-list" data-testid="trade-list">
      {rowsOf(events).map((row, i) => {
        const when = (year: number, round: number) => `${showYear ? `${yearLabel(year)}, ` : ""}vòng ${round}`;
        if (row.kind === "passes") {
          return (
            <li key={i} class="passes">
              <span class="when">{when(row.year, row.round)}</span> bỏ qua: {row.seats.map(seatLabel).join(", ")}
            </li>
          );
        }
        const e = row.event;
        return (
          <li key={i} class={e.accepted ? "offer accepted" : "offer rejected"} data-testid="offer">
            <div class="offer-head">
              <span class="when">{when(e.year, e.round)}</span>
              <SeatTag seat={e.seat} />
              <span>đề nghị</span>
              <span class="status">{e.accepted ? "Thành" : "Không thành"}</span>
            </div>
            <ul class="transfers">
              {groupTransfers(e.transfers).map((g) => (
                <li key={`${g.from}-${g.to}`}>
                  <SeatTag seat={g.from} /> <span aria-label="đưa cho">→</span> <SeatTag seat={g.to} />:{" "}
                  <TransferItems transfers={g.transfers} />
                </li>
              ))}
            </ul>
            <div class="responses">
              {e.responses.map((r) => (
                <span key={r.seat} class={r.accept ? "yes" : "no"}>
                  {seatLabel(r.seat)} {r.accept ? "đồng ý" : "từ chối"}
                </span>
              ))}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
