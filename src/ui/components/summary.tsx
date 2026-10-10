/**
 * The summary at the end of a played game: the standings, every deal the human made with its W against the W of the
 * fair split, the offers that did not go through, and for each year the missed deal of largest G between the human
 * and one other seat, with its fair price. The played game can be saved as a replay or opened in the visualizer.
 */
import { useMemo } from "preact/hooks";
import { serializeReplay } from "../../replay/serialize.ts";
import { GRADE_LABELS, type Opportunity } from "../model/coach.ts";
import { groupTransfers, moneyLabel, numberText, seatLabel, yearLabel } from "../model/labels.ts";
import { loadReplayText, type LoadedReplay } from "../model/load.ts";
import type { DealReview, PlaySession } from "../model/play.ts";
import { CoachReportView } from "./coach.tsx";
import { NumberText, SeatTag } from "./common.tsx";
import { TransferItem, TransferItems } from "./shop-icon.tsx";
import { saveReplay } from "./loader.tsx";
import { ResultCard } from "./result.tsx";

export interface SummaryProps {
  readonly session: PlaySession;
  readonly onOpenReplay: (loaded: LoadedReplay) => void;
  readonly onNewGame: () => void;
}

function signedText(value: DealReview["gap"]): string {
  if (value.sign() === 0) return "0";
  return value.sign() > 0 ? `+${numberText(value)}` : `−${numberText(value.abs())}`;
}

/** Column names of the deal tables; below 640 px each number cell also shows its column's name (styles.css). */
const DEAL_COLUMNS = {
  when: "Lúc",
  items: "Các món",
  w: "W thực",
  wFair: "W ở giá chia đôi",
  gap: "Chênh",
  grade: "Mức",
} as const;

function OfferRows({ rows, human }: { readonly rows: readonly DealReview[]; readonly human: number }) {
  return (
    <>
      {rows.map((d) => (
        <tr
          key={d.index}
          role="row"
          data-testid="deal-row"
          data-index={String(d.index)}
          data-accepted={String(d.accepted)}
          data-w={d.report.w.toString()}
          data-w-fair={d.report.wFair.toString()}
          data-grade={d.report.grade}
        >
          <td role="cell" class="deal-when">
            {yearLabel(d.year)}, vòng {d.round}
            <div class="muted small">{d.proposer === human ? "bạn đề nghị" : `${seatLabel(d.proposer)} đề nghị`}</div>
          </td>
          <td role="cell" class="deal-items">
            <ul class="transfers compact">
              {groupTransfers(d.report.offer.transfers).map((g) => (
                <li key={`${g.from}-${g.to}`}>
                  <SeatTag seat={g.from} /> → <SeatTag seat={g.to} />: <TransferItems transfers={g.transfers} />
                </li>
              ))}
            </ul>
          </td>
          <td role="cell" class="num deal-w" data-label={DEAL_COLUMNS.w}>
            <NumberText text={numberText(d.report.w)} />
          </td>
          <td role="cell" class="num deal-w-fair" data-label={DEAL_COLUMNS.wFair}>
            <NumberText text={numberText(d.report.wFair)} />
          </td>
          <td role="cell" class="num deal-gap" data-label={DEAL_COLUMNS.gap}>
            <NumberText text={signedText(d.gap)} />
          </td>
          <td role="cell" class="deal-grade">
            <span class={`grade grade-${d.report.grade}`}>{GRADE_LABELS[d.report.grade]}</span>
          </td>
        </tr>
      ))}
    </>
  );
}

/**
 * A table of deals. Below 640 px styles.css lays each row out as a small card (a grid) instead of six columns, which
 * no phone font fits; the elements carry explicit table roles because some browsers drop the semantics of a table
 * whose display changes.
 */
function OfferTable({
  rows,
  human,
  caption,
  testId,
  total,
}: {
  readonly rows: readonly DealReview[];
  readonly human: number;
  readonly caption: string;
  readonly testId: string;
  readonly total?: { readonly w: DealReview["gap"]; readonly wFair: DealReview["gap"] };
}) {
  return (
    <div class="table-wrap">
      <table class="deal-table" role="table" data-testid={testId}>
        <caption class="muted small">{caption}</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              {DEAL_COLUMNS.when}
            </th>
            <th scope="col" role="columnheader">
              {DEAL_COLUMNS.items}
            </th>
            <th scope="col" role="columnheader" class="num">
              {DEAL_COLUMNS.w}
            </th>
            <th scope="col" role="columnheader" class="num">
              {DEAL_COLUMNS.wFair}
            </th>
            <th scope="col" role="columnheader" class="num">
              {DEAL_COLUMNS.gap}
            </th>
            <th scope="col" role="columnheader">
              {DEAL_COLUMNS.grade}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <OfferRows rows={rows} human={human} />
          {total === undefined ? null : (
            <tr
              class="total"
              role="row"
              data-testid="deal-total"
              data-w={total.w.toString()}
              data-w-fair={total.wFair.toString()}
            >
              <td role="cell" class="deal-when" colSpan={2}>
                Cộng
              </td>
              <td role="cell" class="num deal-w" data-label={DEAL_COLUMNS.w}>
                <NumberText text={numberText(total.w)} />
              </td>
              <td role="cell" class="num deal-w-fair" data-label={DEAL_COLUMNS.wFair}>
                <NumberText text={numberText(total.wFair)} />
              </td>
              <td role="cell" class="num deal-gap" data-label={DEAL_COLUMNS.gap}>
                <NumberText text={signedText(total.w.sub(total.wFair))} />
              </td>
              <td role="cell" class="deal-grade" />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function OpportunityText({ o, human }: { readonly o: Opportunity; readonly human: number }) {
  const t = o.transfer;
  const item = <TransferItem transfer={t} />;
  const deal =
    o.role === "buyer" ? (
      <>
        Mua {item} của {seatLabel(t.from)}
      </>
    ) : (
      <>
        Bán {item} cho {seatLabel(t.to)}
      </>
    );
  return (
    <>
      <strong>{deal}</strong>: {seatLabel(t.from)} mất {o.loss} mỗi năm, {t.to === human ? "bạn" : seatLabel(t.to)} được{" "}
      {o.gain} mỗi năm, G = {o.G}. Sàn {numberText(o.prices.floor)}, trần {numberText(o.prices.ceiling)}, giá chia đôi{" "}
      {numberText(o.prices.fair)}; ở giá đó W của bạn là {numberText(o.wFair)}.
    </>
  );
}

export function PlaySummaryView({ session, onOpenReplay, onNewGame }: SummaryProps) {
  const summary = useMemo(() => session.summary(), [session]);
  const loaded = useMemo<LoadedReplay>(() => {
    const text = serializeReplay(summary.replay);
    const base = loadReplayText(text, `ván vừa chơi (${session.players} người, seed ${session.seed}, bạn ở ${seatLabel(session.human)})`);
    return { ...base, fileName: session.fileName };
  }, [summary]);
  const human = session.human;
  const rejected = summary.offers.filter((o) => !o.accepted);
  const { result } = summary;
  return (
    <div class="play-summary" data-testid="play-summary">
      <section class="panel" aria-labelledby="summary-title">
        <div class="panel-head">
          <h2 id="summary-title">Tổng kết ván</h2>
          <div class="action-row">
            <button type="button" class="button" data-testid="play-save" onClick={() => saveReplay(loaded)}>
              Lưu replay
            </button>
            <button type="button" class="button" data-testid="play-open-replay" onClick={() => onOpenReplay(loaded)}>
              Mở trong trình xem replay
            </button>
            <button type="button" class="button primary" data-testid="play-new" onClick={onNewGame}>
              Ván mới
            </button>
          </div>
        </div>
        <p data-testid="summary-score" data-rank={String(result.rank[human] ?? 0)} data-score={String(result.score[human] ?? 0)}>
          Bạn ({seatLabel(human)}) xếp hạng {result.rank[human]} với {moneyLabel(result.score[human] ?? 0)}.{" "}
          {result.winners.includes(human) ? "Bạn thắng." : `${result.winners.map(seatLabel).join(", ")} thắng.`}{" "}
          {loaded.check.ok ? "Replay của ván phát lại khớp từng sự kiện." : `Replay không phát lại được: ${loaded.check.message}`}
        </p>
      </section>
      <ResultCard replay={summary.replay} />
      <section class="panel" aria-labelledby="deals-title" data-testid="summary-deals">
        <div class="panel-head">
          <h2 id="deals-title">Thương vụ của bạn</h2>
        </div>
        {summary.deals.length === 0 ? (
          <p class="muted">Bạn không làm thương vụ nào trong ván này.</p>
        ) : (
          <OfferTable
            rows={summary.deals}
            human={human}
            caption="W thực là W của bạn ở giá đã chốt; W ở giá chia đôi là W nếu tiền đặt đúng giá chia đôi (chuỗi: giá chia đều cho ba bên). λ đều, chưa tính quyền chọn."
            testId="deal-table"
            total={summary.totals}
          />
        )}
        {rejected.length === 0 ? null : (
          <OfferTable
            rows={rejected}
            human={human}
            caption="Offer không thành: W là W bạn đã có nếu offer thành."
            testId="rejected-table"
          />
        )}
      </section>
      <section class="panel" aria-labelledby="missed-title" data-testid="summary-missed">
        <div class="panel-head">
          <h2 id="missed-title">Cơ hội bị bỏ lỡ mỗi năm</h2>
        </div>
        <p class="muted small">
          Lúc pha giao dịch mỗi năm bắt đầu, trong mọi thương vụ một lô hay một ô giữa bạn và một người khác, thương vụ
          có G lớn nhất mà không offer nào trong năm thực hiện.
        </p>
        <ol class="missed-list">
          {summary.years.map((y) => (
            <li
              key={y.year}
              data-testid="missed-year"
              data-year={String(y.year)}
              data-found={String(y.found)}
              data-g={y.missed === null ? "" : String(y.missed.G)}
            >
              <span class="when">Năm {yearLabel(y.year)}</span>{" "}
              {y.missed === null ? (
                y.found === 0 ? (
                  "Không có thương vụ nào với bạn tạo được giá trị (G dương)."
                ) : (
                  "Bạn đã làm mọi thương vụ G dương thấy được lúc đầu pha."
                )
              ) : (
                <>
                  <OpportunityText o={y.missed} human={human} />
                  {y.tried ? " Bạn đã đưa offer này nhưng bị từ chối." : ""}
                </>
              )}
            </li>
          ))}
        </ol>
      </section>
      {summary.offers.length === 0 ? null : (
        <section class="panel" aria-labelledby="summary-coach-title">
          <div class="panel-head">
            <h2 id="summary-coach-title">Chi tiết từng offer</h2>
          </div>
          <ol class="coach-history">
            {summary.offers.map((o) => (
              <li key={o.index}>
                <details>
                  <summary>
                    Năm {yearLabel(o.year)}, vòng {o.round}: {o.accepted ? "thành" : "không thành"}; mức{" "}
                    {GRADE_LABELS[o.report.grade]}
                  </summary>
                  <CoachReportView report={o.report} />
                </details>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
