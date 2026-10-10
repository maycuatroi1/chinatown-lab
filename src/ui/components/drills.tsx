/**
 * Drill mode: quick-calculation exercises on positions of real games. Each question is timed; after the answer
 * the page grades it, shows the right answer from the valuation module and the worked solution, and the Leitner
 * boxes pick the next kind. Rounds have ROUND_SIZE questions. Progress (boxes, accuracy, time) is kept in
 * localStorage when the browser allows it and in memory otherwise.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { findShops } from "../../engine/shops.ts";
import { MAX_SEED } from "../../engine/rng.ts";
import {
  DRILL_KIND_LABELS,
  DRILL_KINDS,
  answerText,
  boardOf,
  drillShop,
  generateDrill,
  grade,
  type Drill,
} from "../model/drill.ts";
import {
  BOX_COUNT,
  BOX_INTERVALS,
  ROUND_SIZE,
  boxesOf,
  browserStorage,
  freshProgress,
  loadProgress,
  nextQuestion,
  recordAnswer,
  saveProgress,
  totalsOf,
  withBase,
  type DrillProgress,
  type Question,
} from "../model/leitner.ts";
import { Board, LotInspector } from "./board.tsx";
import { SeatTag, seatClass } from "./common.tsx";
import { ShopChip, ShopKey } from "./shop-icon.tsx";
import { SHOP_IDS } from "../../engine/board.ts";

/** A seed for a first visit: the clock, so two visits do not start on the same questions. */
function clockSeed(): number {
  return Date.now() % (MAX_SEED + 1);
}

/** Seconds with one decimal and a decimal comma: "12,3 s". */
export function secondsText(ms: number): string {
  return `${(ms / 1000).toFixed(1).replace(".", ",")} s`;
}

function percentText(correct: number, answered: number): string {
  return answered === 0 ? "chưa có" : `${Math.round((100 * correct) / answered)}%`;
}

/**
 * Time spent on the current question while `running`; it stops while the question is answered or the mode is
 * hidden, and starts again from zero when `key` changes.
 */
function useStopwatch(running: boolean, key: unknown): () => number {
  const spent = useRef(0);
  const since = useRef<number | null>(null);
  const lastKey = useRef(key);
  const [, setTick] = useState(0);
  if (lastKey.current !== key) {
    // A new question: reset during the render that shows it, so it never shows the time of the one before.
    lastKey.current = key;
    spent.current = 0;
    since.current = running ? performance.now() : null;
  }
  useEffect(() => {
    if (!running) return undefined;
    since.current = performance.now();
    const timer = setInterval(() => setTick((t) => t + 1), 100);
    return () => {
      clearInterval(timer);
      if (since.current !== null) spent.current += performance.now() - since.current;
      since.current = null;
    };
  }, [running, key]);
  return () => spent.current + (since.current === null ? 0 : performance.now() - since.current);
}

interface Round {
  readonly answered: number;
  readonly correct: number;
  readonly ms: number;
}

const NEW_ROUND: Round = { answered: 0, correct: 0, ms: 0 };

interface Answered {
  readonly correct: boolean;
  readonly given: string;
  readonly ms: number;
}

type Generated = { readonly drill: Drill } | { readonly error: string };

export function DrillsMode({ active }: { readonly active: boolean }) {
  const storage = useMemo(browserStorage, []);
  const initial = useMemo(() => loadProgress(storage, clockSeed()), [storage]);
  const [progress, setProgress] = useState<DrillProgress>(initial.progress);
  const [stored, setStored] = useState(initial.status !== "blocked");
  const [question, setQuestion] = useState<Question>(() => nextQuestion(initial.progress));
  const [round, setRound] = useState<Round>(NEW_ROUND);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [roundDone, setRoundDone] = useState(false);
  const [input, setInput] = useState("");
  const [chosenLot, setChosenLot] = useState<number | null>(null);
  const [inspected, setInspected] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [seedText, setSeedText] = useState(String(initial.progress.base));
  const [seedError, setSeedError] = useState<string | null>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const answerInput = useRef<HTMLInputElement>(null);

  const generated = useMemo<Generated>(() => {
    try {
      return { drill: generateDrill(question.seed, question.kind) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [question]);
  const drill = "drill" in generated ? generated.drill : null;
  const asking = drill !== null && answered === null && !roundDone;
  const elapsed = useStopwatch(active && asking, question);

  useEffect(() => {
    if (answered !== null) nextButton.current?.focus();
  }, [answered]);
  useEffect(() => {
    if (active && asking) answerInput.current?.focus();
  }, [question, active]);

  const store = (next: DrillProgress) => {
    setProgress(next);
    setStored(saveProgress(storage, next));
  };

  const ask = (q: Question) => {
    setQuestion(q);
    setAnswered(null);
    setInput("");
    setChosenLot(null);
    setInspected(null);
    setMessage(null);
  };

  const startRound = (from: DrillProgress) => {
    setRound(NEW_ROUND);
    setRoundDone(false);
    ask(nextQuestion(from));
  };

  const submit = (event: Event) => {
    event.preventDefault();
    if (drill === null || !asking) return;
    const verdict = grade(drill, drill.answer.type === "lot" ? String(chosenLot ?? "") : input);
    if (!verdict.ok) {
      setMessage(verdict.message);
      return;
    }
    const ms = elapsed();
    store(recordAnswer(progress, question, verdict.correct, ms));
    setAnswered({ correct: verdict.correct, given: verdict.given, ms });
    setRound((r) => ({ answered: r.answered + 1, correct: r.correct + (verdict.correct ? 1 : 0), ms: r.ms + ms }));
    setMessage(null);
  };

  const goNext = () => {
    if (round.answered >= ROUND_SIZE) setRoundDone(true);
    else ask(nextQuestion(progress));
  };

  const applySeed = (event: Event) => {
    event.preventDefault();
    const text = seedText.trim();
    const seed = Number(text);
    if (!/^\d+$/.test(text) || seed > MAX_SEED) {
      setSeedError(`Seed phải là số nguyên từ 0 tới ${MAX_SEED}.`);
      return;
    }
    setSeedError(null);
    const next = withBase(progress, seed);
    store(next);
    startRound(next);
  };

  const reset = () => {
    setSeedError(null);
    const next = freshProgress(clockSeed());
    store(next);
    setSeedText(String(next.base));
    startRound(next);
  };

  const pickLot = (lot: number | null) => {
    setInspected(lot);
    if (lot !== null && asking && drill?.answer.type === "lot" && drill.answer.choices.includes(lot)) setChosenLot(lot);
  };

  return (
    <main class="drills" data-testid="drills">
      <div class="drill-main">
        {roundDone ? (
          <RoundSummary round={round} onNewRound={() => startRound(progress)} />
        ) : (
          <section
            class="panel drill-card"
            aria-labelledby="drill-title"
            data-testid="drill"
            data-kind={question.kind}
            data-seed={String(question.seed)}
            data-retry={String(question.retry)}
            data-state={answered === null ? "asking" : "answered"}
          >
            <div class="panel-head">
              <h2 id="drill-title">
                Câu {Math.min(ROUND_SIZE, round.answered + (answered === null ? 1 : 0))}/{ROUND_SIZE}:{" "}
                {DRILL_KIND_LABELS[question.kind]}
                {question.retry ? <span class="badge">làm lại câu sai</span> : null}
              </h2>
              <span class="timer" data-testid="drill-timer" aria-live="off">
                {secondsText(answered === null ? elapsed() : answered.ms)}
              </span>
            </div>
            {drill === null ? (
              <p class="status error" role="alert" data-testid="drill-error">
                {"error" in generated ? generated.error : ""}
              </p>
            ) : (
              <DrillBody
                drill={drill}
                answered={answered}
                input={input}
                chosenLot={chosenLot}
                message={message}
                inputRef={answerInput}
                nextRef={nextButton}
                lastOfRound={round.answered >= ROUND_SIZE}
                onInput={setInput}
                onChoose={setChosenLot}
                onSubmit={submit}
                onNext={goNext}
              />
            )}
          </section>
        )}
        {drill === null || roundDone ? null : (
          <DrillBoard
            drill={drill}
            reveal={answered !== null}
            chosenLot={chosenLot}
            inspected={inspected}
            onSelectLot={pickLot}
          />
        )}
      </div>
      <div class="drill-side">
        <ProgressPanel
          progress={progress}
          round={round}
          stored={stored}
          seedText={seedText}
          seedError={seedError}
          onSeedText={setSeedText}
          onApplySeed={applySeed}
          onReset={reset}
        />
      </div>
    </main>
  );
}

interface DrillBodyProps {
  readonly drill: Drill;
  readonly answered: Answered | null;
  readonly input: string;
  readonly chosenLot: number | null;
  readonly message: string | null;
  readonly inputRef: { current: HTMLInputElement | null };
  readonly nextRef: { current: HTMLButtonElement | null };
  readonly lastOfRound: boolean;
  readonly onInput: (text: string) => void;
  readonly onChoose: (lot: number) => void;
  readonly onSubmit: (event: Event) => void;
  readonly onNext: () => void;
}

function DrillBody(props: DrillBodyProps) {
  const { drill, answered } = props;
  const answer = drill.answer;
  const shop = drillShop(drill.task);
  return (
    <>
      <p class="muted small" data-testid="drill-context">
        {drill.context}
      </p>
      <ul class="roles" aria-label="Các ghế trong câu hỏi">
        {drill.roles.map((r) => (
          <li key={r.label}>
            {r.label}: <SeatTag seat={r.seat} />
          </li>
        ))}
      </ul>
      <p class="drill-prompt" data-testid="drill-prompt">
        {drill.prompt}
      </p>
      {shop === null ? null : (
        <p class="drill-shop small" data-testid="drill-shop" data-shop={shop}>
          Loại ô trong câu hỏi: <ShopChip shop={shop} />
        </p>
      )}
      <details class="hint">
        <summary>Công thức</summary>
        <p>{drill.hint}</p>
      </details>
      <form class="answer-form" onSubmit={props.onSubmit} data-testid="drill-form">
        {answer.type === "number" ? (
          <label class="answer-field">
            <span>Trả lời</span>
            <input
              ref={props.inputRef}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={props.input}
              disabled={answered !== null}
              data-testid="drill-input"
              onInput={(e) => props.onInput(e.currentTarget.value)}
            />
            <span class="muted small">{answer.unit === "perYear" ? "nghìn đô mỗi năm" : "nghìn đô"}</span>
          </label>
        ) : (
          <div class="lot-choices" role="group" aria-label="Chọn lô">
            {answer.choices.map((lot) => {
              const right = answered !== null && answer.lots.includes(lot);
              return (
                <button
                  key={lot}
                  type="button"
                  class={right ? "chip right" : "chip"}
                  aria-pressed={props.chosenLot === lot}
                  disabled={answered !== null}
                  data-lot-choice={lot}
                  onClick={() => props.onChoose(lot)}
                >
                  Lô {lot}
                </button>
              );
            })}
          </div>
        )}
        {answered === null ? (
          <button type="submit" class="button primary" data-testid="drill-submit">
            Trả lời
          </button>
        ) : null}
      </form>
      {props.message === null ? null : (
        <p class="status error" role="alert" data-testid="drill-message">
          {props.message}
        </p>
      )}
      {answered === null ? null : (
        <div class="solution" data-testid="drill-solution">
          <p
            class={answered.correct ? "verdict right" : "verdict wrong"}
            data-testid="drill-verdict"
            data-correct={String(answered.correct)}
            role="status"
          >
            <strong>{answered.correct ? "Đúng." : "Chưa đúng."}</strong> Bạn trả lời {answered.given}; đáp án{" "}
            <span data-testid="drill-answer">{answerText(drill)}</span>. Thời gian {secondsText(answered.ms)}.
          </p>
          <h3>Lời giải</h3>
          <ol class="steps" data-testid="drill-steps">
            {drill.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
          <button type="button" class="button primary" ref={props.nextRef} onClick={props.onNext} data-testid="drill-next">
            {props.lastOfRound ? "Xem kết quả lượt" : "Câu tiếp"}
          </button>
        </div>
      )}
    </>
  );
}

function DrillBoard({
  drill,
  reveal,
  chosenLot,
  inspected,
  onSelectLot,
}: {
  readonly drill: Drill;
  readonly reveal: boolean;
  readonly chosenLot: number | null;
  readonly inspected: number | null;
  readonly onSelectLot: (lot: number | null) => void;
}) {
  const state = useMemo(() => boardOf(drill.position), [drill]);
  const shops = useMemo(() => findShops([null, ...state.owner], [null, ...state.shop]), [state]);
  const highlight = useMemo(() => {
    const lots = new Set(drill.focusLots);
    if (drill.answer.type === "lot") for (const lot of reveal ? drill.answer.lots : []) lots.add(lot);
    if (chosenLot !== null) lots.add(chosenLot);
    return lots;
  }, [drill, reveal, chosenLot]);
  const pos = drill.position;
  return (
    <section class="panel" aria-labelledby="drill-board-title">
      <div class="panel-head">
        <h2 id="drill-board-title">Bàn lúc ra câu hỏi</h2>
        <span class="muted small">Viền xanh: lô câu hỏi nhắc tới</span>
      </div>
      <Board
        state={state}
        shops={shops}
        changed={new Set<number>()}
        highlight={highlight}
        selectedLot={inspected}
        onSelectLot={onSelectLot}
      />
      <LotInspector lot={inspected} state={state} shops={shops} changed={new Set<number>()} />
      <ShopKey />
      <h3>Ô trên tay</h3>
      <ul class="seat-list hands" data-testid="drill-hands">
        {pos.hands.map((hand, seat) => {
          const empty = pos.owner.filter((o, lot) => lot > 0 && o === seat && pos.shopAt[lot] === -1).length;
          return (
            <li key={seat} class={`seat-card ${seatClass(seat)}`}>
              <div class="seat-top">
                <SeatTag seat={seat} />
                <span class="muted small">{empty} lô trống</span>
              </div>
              <div class="seat-hand">
                {hand.every((c) => c === 0) ? (
                  <span class="muted">Không có ô trên tay</span>
                ) : (
                  SHOP_IDS.map((shop, t) =>
                    (hand[t] ?? 0) > 0 ? <ShopChip key={shop} shop={shop} count={hand[t] ?? 0} /> : null,
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RoundSummary({ round, onNewRound }: { readonly round: Round; readonly onNewRound: () => void }) {
  return (
    <section class="panel drill-card" aria-labelledby="round-title" data-testid="round-summary">
      <h2 id="round-title">Hết lượt {ROUND_SIZE} câu</h2>
      <p data-testid="round-score" data-correct={String(round.correct)} data-answered={String(round.answered)}>
        Đúng {round.correct}/{round.answered}, trung bình{" "}
        {secondsText(round.answered === 0 ? 0 : round.ms / round.answered)} mỗi câu.
      </p>
      <button type="button" class="button primary" onClick={onNewRound} data-testid="drill-new-round">
        Lượt mới
      </button>
    </section>
  );
}

interface ProgressPanelProps {
  readonly progress: DrillProgress;
  readonly round: Round;
  readonly stored: boolean;
  readonly seedText: string;
  readonly seedError: string | null;
  readonly onSeedText: (text: string) => void;
  readonly onApplySeed: (event: Event) => void;
  readonly onReset: () => void;
}

function ProgressPanel(props: ProgressPanelProps) {
  const { progress, round, stored, seedText, seedError, onSeedText, onApplySeed, onReset } = props;
  const totals = totalsOf(Object.values(progress.stats));
  const boxes = boxesOf(progress);
  return (
    <section class="panel" aria-labelledby="progress-title" data-testid="drill-stats">
      <div class="panel-head">
        <h2 id="progress-title">Tiến độ</h2>
      </div>
      <p data-testid="drill-totals" data-answered={String(totals.answered)} data-correct={String(totals.correct)}>
        Lượt này {round.answered}/{ROUND_SIZE} câu, đúng {round.correct}. Tất cả: {totals.answered} câu, đúng{" "}
        {percentText(totals.correct, totals.answered)}
        {totals.meanMs === null ? "" : `, trung bình ${secondsText(totals.meanMs)} mỗi câu`}.
      </p>
      <h3>Hộp Leitner</h3>
      <ol class="boxes" data-testid="leitner-boxes">
        {boxes.map((kinds, i) => (
          <li key={i} class="box" data-testid={`box-${i + 1}`} data-count={String(kinds.length)}>
            <span class="box-name">
              Hộp {i + 1}
              <span class="muted small"> lặp sau {BOX_INTERVALS[i]} câu</span>
            </span>
            <span class="box-kinds">
              {kinds.length === 0 ? (
                <span class="muted small">trống</span>
              ) : (
                kinds.map((k) => (
                  <span key={k} class="kind-chip" data-kind={k}>
                    {DRILL_KIND_LABELS[k]}
                  </span>
                ))
              )}
            </span>
          </li>
        ))}
      </ol>
      <p class="muted small">
        Trả lời đúng thì loại câu lên một hộp (tới hộp {BOX_COUNT}), sai thì về hộp 1 và câu sai được hỏi lại.
      </p>
      <h3>Theo loại câu</h3>
      <div class="table-wrap">
        <table class="kind-table" data-testid="kind-table">
          <thead>
            <tr>
              <th scope="col">Loại</th>
              <th scope="col" class="num">
                Hộp
              </th>
              <th scope="col" class="num">
                Đúng
              </th>
              <th scope="col" class="num">
                Trung bình
              </th>
            </tr>
          </thead>
          <tbody>
            {DRILL_KINDS.map((k) => {
              const s = progress.stats[k];
              return (
                <tr key={k} data-kind={k} data-answered={String(s.answered)} data-correct={String(s.correct)}>
                  <th scope="row">{DRILL_KIND_LABELS[k]}</th>
                  <td class="num">{progress.cards[k].box}</td>
                  <td class="num" title={percentText(s.correct, s.answered)}>
                    {s.correct}/{s.answered}
                  </td>
                  <td class="num">{s.answered === 0 ? "" : secondsText(s.totalMs / s.answered)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {stored ? (
        <p class="muted small" data-testid="storage-ok">
          Tiến độ lưu trong trình duyệt này (localStorage).
        </p>
      ) : (
        <p class="warn small" data-testid="storage-warning">
          Trình duyệt không cho lưu vào localStorage: tiến độ chỉ giữ tới khi đóng trang.
        </p>
      )}
      <form class="seed-form" onSubmit={onApplySeed}>
        <label>
          Seed câu hỏi
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            size={11}
            value={seedText}
            data-testid="drill-seed"
            onInput={(e) => onSeedText(e.currentTarget.value)}
          />
        </label>
        <button type="submit" class="button" data-testid="drill-seed-apply">
          Lượt mới từ seed này
        </button>
        <button type="button" class="button" onClick={onReset} data-testid="drill-reset">
          Xoá tiến độ
        </button>
      </form>
      {seedError === null ? null : (
        <p class="status error" role="alert" data-testid="drill-seed-error">
          {seedError}
        </p>
      )}
      <p class="muted small">
        Cùng seed và cùng tiến độ thì ra cùng câu hỏi. Ghế đánh số từ 0 như trong replay; câu hỏi lấy từ ván của bot
        random mà npm run sim chơi với seed ván ghi ở đầu câu.
      </p>
    </section>
  );
}
