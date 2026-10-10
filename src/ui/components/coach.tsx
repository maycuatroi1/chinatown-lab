/**
 * The coach's panel: for one offer, the grade of the human's W, the marginal value of every lot and tile in it, G,
 * delta V and W of every party, and the floor, ceiling and fair price (or the chain's limits and equal prices). The
 * numbers are those of `coachOffer` (src/ui/model/coach.ts), which takes them from the valuation module; the panel
 * only writes them. Exact values also go into data attributes, so the UI test can compare them with the module.
 */
import type { Rational } from "../../valuation/index.ts";
import { GRADE_LABELS, type CoachReport, type CoachResult } from "../model/coach.ts";
import { moneyLabel, numberText, seatLabel } from "../model/labels.ts";
import { NumberText, SeatTag } from "./common.tsx";
import { TransferItem } from "./shop-icon.tsx";

const GRADE_TEXT: Readonly<Record<CoachReport["grade"], string>> = {
  good: "W của bạn không thấp hơn W ở giá chia đôi: bạn giữ ít nhất phần lời công bằng của mình.",
  fair: "W dương nhưng thấp hơn W ở giá chia đôi: thương vụ có lời, nhưng bạn nhường bớt phần của mình.",
  bad: "W không dương: sau thương vụ bạn không hơn được đối thủ, có khi còn tụt lại.",
};

/** A number with its sign, as a change: "+80", "−40/3 (≈ −13,33)". */
function signed(value: Rational): string {
  const text = numberText(value.abs());
  if (value.sign() === 0) return "0";
  return value.sign() > 0 ? `+${text}` : `−${text}`;
}

function Num({ value, testId }: { readonly value: Rational; readonly testId?: string }) {
  return (
    <span class="num" data-testid={testId} data-value={value.toString()}>
      {numberText(value)}
    </span>
  );
}

function PriceTerms({ report }: { readonly report: CoachReport }) {
  const t = report.terms;
  if (t.kind === "pair") {
    const you = report.seat;
    const other = (seat: number) => (seat === you ? "bạn" : seatLabel(seat));
    const { prices } = t;
    const notes: string[] = [];
    if (prices.ceiling.lt(t.price)) notes.push(`Giá trong offer cao hơn trần của ${other(t.buyer)}.`);
    if (prices.floor.gt(t.price)) notes.push(`Giá trong offer thấp hơn sàn của ${other(t.seller)}.`);
    if (!prices.worthDoing) notes.push("a không lớn hơn l: không có giá nào làm cả hai cùng lời.");
    return (
      <div
        class="coach-prices"
        data-testid="coach-prices"
        data-kind="pair"
        data-role={t.role}
        data-buyer={t.buyer}
        data-seller={t.seller}
        data-a={prices.a.toString()}
        data-l={prices.l.toString()}
        data-ceiling={prices.ceiling.toString()}
        data-floor={prices.floor.toString()}
        data-fair={prices.fair.toString()}
        data-opening={t.opening.toString()}
        data-price={String(t.price)}
      >
        <p>
          Bạn là <strong>{t.role === "buyer" ? "người mua" : "người bán"}</strong>: {other(t.buyer)} trả tiền,{" "}
          {other(t.seller)} nhận. a = {numberText(prices.a)} là phần người mua được, l = {numberText(prices.l)} là phần
          người bán mất, chưa tính tiền.
        </p>
        <dl class="coach-grid">
          <dt>Trần của {other(t.buyer)}</dt>
          <dd>
            <Num value={prices.ceiling} />
          </dd>
          <dt>Sàn của {other(t.seller)}</dt>
          <dd>
            <Num value={prices.floor} />
          </dd>
          <dt>Giá chia đôi</dt>
          <dd>
            <Num value={prices.fair} />
          </dd>
          <dt>Giá mở của bạn</dt>
          <dd>
            <Num value={t.opening} />
          </dd>
          <dt>Giá trong offer</dt>
          <dd class="num">
            {t.price >= 0 ? `${other(t.buyer)} trả ${moneyLabel(t.price)}` : `${other(t.seller)} trả ${moneyLabel(-t.price)}`}
          </dd>
        </dl>
        {notes.map((n) => (
          <p key={n} class="warn small">
            {n}
          </p>
        ))}
      </div>
    );
  }
  if (t.kind === "chain") {
    const c = t.chain;
    const name = (seat: number) => (seat === report.seat ? `${seatLabel(seat)} (bạn)` : seatLabel(seat));
    const notes: string[] = [];
    if (c.p1MinIfBKnows.gt(t.p1)) notes.push(`p1 thấp hơn sàn của ${name(t.holder)}.`);
    if (c.p2Max.lt(t.p2)) notes.push(`p2 cao hơn trần của ${name(t.last)}.`);
    if (!c.marginNeeded.lt(t.p2 - t.p1)) notes.push(`p2 − p1 chưa vượt mức ${name(t.middle)} cần.`);
    if (!c.feasible) notes.push("(1 − 2λ)G không dương: không có giá nào làm cả ba cùng lời.");
    return (
      <div
        class="coach-prices"
        data-testid="coach-prices"
        data-kind="chain"
        data-holder={t.holder}
        data-middle={t.middle}
        data-last={t.last}
        data-p1={String(t.p1)}
        data-p2={String(t.p2)}
        data-p1-floor={c.p1MinIfBKnows.toString()}
        data-p2-ceiling={c.p2Max.toString()}
        data-p1-equal={c.p1Equal.toString()}
        data-p2-equal={c.p2Equal.toString()}
        data-total-w={c.totalW.toString()}
      >
        <p>
          Chuỗi ba bên: {name(t.holder)} (B) đưa món cho {name(t.last)} (C); {name(t.middle)} (A) trả B p1 ={" "}
          {moneyLabel(t.p1)} và nhận của C p2 = {moneyLabel(t.p2)}. b = {numberText(c.b)}, c = {numberText(c.c)}.
        </p>
        <dl class="coach-grid">
          <dt>Sàn của B cho p1</dt>
          <dd>
            <Num value={c.p1MinIfBKnows} />
          </dd>
          <dt>Trần của C cho p2</dt>
          <dd>
            <Num value={c.p2Max} />
          </dd>
          <dt>A cần p2 − p1 hơn</dt>
          <dd>
            <Num value={c.marginNeeded} />
          </dd>
          <dt>Giá chia đều p1, p2</dt>
          <dd class="num">
            {numberText(c.p1Equal)}; {numberText(c.p2Equal)}
          </dd>
          <dt>Tổng W ba bên</dt>
          <dd>
            <Num value={c.totalW} />
          </dd>
        </dl>
        {notes.map((n) => (
          <p key={n} class="warn small">
            {n}
          </p>
        ))}
      </div>
    );
  }
  return (
    <p class="muted small" data-testid="coach-prices" data-kind="other">
      Sàn, trần và giá chia đôi chỉ có cho thương vụ hai bên hoặc chuỗi một món qua ba người. Mốc so sánh là một phần
      ba tổng W của ba bên.
    </p>
  );
}

export function CoachReportView({ report }: { readonly report: CoachReport }) {
  const gap = report.w.sub(report.wFair);
  return (
    <div
      class={`coach-report grade-${report.grade}`}
      data-testid="coach-report"
      data-grade={report.grade}
      data-w={report.w.toString()}
      data-w-fair={report.wFair.toString()}
      data-g={report.G.toString()}
      data-r={String(report.R)}
    >
      <p class="coach-verdict">
        <span class={`grade grade-${report.grade}`} data-testid="coach-grade">
          {GRADE_LABELS[report.grade]}
        </span>{" "}
        {GRADE_TEXT[report.grade]}
      </p>
      <dl class="coach-grid">
        <dt>W của bạn</dt>
        <dd>
          <Num value={report.w} testId="coach-w" />
        </dd>
        <dt>W ở giá chia đôi</dt>
        <dd>
          <Num value={report.wFair} testId="coach-w-fair" />
        </dd>
        <dt>Chênh</dt>
        <dd class="num">{signed(gap)}</dd>
        <dt>G của offer</dt>
        <dd>
          <Num value={report.G} testId="coach-g" />
        </dd>
      </dl>
      {report.canPay ? null : (
        <p class="warn small" data-testid="coach-cannot-pay">
          Bạn không đủ tiền để đưa số tiền trong offer.
        </p>
      )}
      {report.items.length === 0 ? null : (
        <div class="table-wrap">
          <table class="coach-items" data-testid="coach-items">
            <caption class="muted small">Giá trị biên mỗi năm (m) và G của từng món nếu chuyển riêng</caption>
            <thead>
              <tr>
                <th scope="col">Món</th>
                <th scope="col" class="num">
                  Người đưa mất
                </th>
                <th scope="col" class="num">
                  Người nhận được
                </th>
                <th scope="col" class="num">
                  G
                </th>
              </tr>
            </thead>
            <tbody>
              {report.items.map((item, i) => (
                <tr
                  key={i}
                  data-testid="coach-item"
                  data-loss={String(item.loss)}
                  data-gain={String(item.gain)}
                  data-item-g={String(item.G)}
                >
                  <th scope="row">
                    <TransferItem transfer={item.transfer} />: {seatLabel(item.transfer.from)} → {seatLabel(item.transfer.to)}
                  </th>
                  <td class="num">{item.loss}</td>
                  <td class="num">{item.gain}</td>
                  <td class="num">{item.G}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div class="table-wrap">
        <table class="coach-parties" data-testid="coach-parties">
          <caption class="muted small">ΔV = tiền nhận + R × thay đổi thu nhập năm; W với λ đều</caption>
          <thead>
            <tr>
              <th scope="col">Bên</th>
              <th scope="col" class="num">
                Tiền
              </th>
              <th scope="col" class="num">
                Thu nhập năm
              </th>
              <th scope="col" class="num">
                ΔV
              </th>
              <th scope="col" class="num">
                W
              </th>
            </tr>
          </thead>
          <tbody>
            {report.values.map((v) => (
              <tr key={v.seat} data-seat={v.seat} data-delta={v.delta.toString()} data-party-w={v.w.toString()}>
                <th scope="row">
                  <SeatTag seat={v.seat} />
                  {v.seat === report.seat ? " (bạn)" : ""}
                </th>
                <td class="num">{v.cash > 0 ? `+${v.cash}` : v.cash < 0 ? `−${-v.cash}` : "0"}</td>
                <td class="num">{v.incomeChange > 0 ? `+${v.incomeChange}` : v.incomeChange < 0 ? `−${-v.incomeChange}` : "0"}</td>
                <td class="num">
                  <NumberText text={numberText(v.delta)} />
                </td>
                <td class="num">
                  <NumberText text={numberText(v.w)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PriceTerms report={report} />
      <p class="muted small">
        R = {report.R} lần nhận thu nhập còn lại, λ = {report.lambda.toString()} cho mỗi đối thủ (trọng số đều), chưa
        tính quyền chọn (ΔO = 0). W của đối tác là ước tính với cùng λ; bot có cách đặt λ riêng. Tiền tính bằng nghìn
        đô.
      </p>
    </div>
  );
}

/** The coach's panel for a draft or a received offer: the report, or why there is none. */
export function CoachPanel({ result, title }: { readonly result: CoachResult | null; readonly title: string }) {
  return (
    <section class="panel coach" aria-labelledby="coach-title" data-testid="coach">
      <div class="panel-head">
        <h2 id="coach-title">{title}</h2>
      </div>
      {result === null ? (
        <p class="muted" data-testid="coach-empty">
          Thêm món vào offer để huấn luyện viên chấm.
        </p>
      ) : result.ok ? (
        <CoachReportView report={result.report} />
      ) : (
        <p class="warn" data-testid="coach-error">
          Chưa chấm được: {result.message}.
        </p>
      )}
    </section>
  );
}
