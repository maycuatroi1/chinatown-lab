/**
 * Play mode (#choi): the human plays one seat against the bots of src/bots in the browser. On each of its requests
 * the page shows what the human may see (the board, every hand, the offers, its own money; the money of the others
 * only as derived from the public history, and hidden by default since the spec keeps money secret) and the form for
 * the decision: building cards to keep, an offer to compose or pass, an offer to answer, tiles to place. The coach
 * grades every offer the human composes or receives; at the end a summary compares each deal with the fair split
 * and names the missed deal of largest G of each year. The played game saves as a replay the visualizer opens.
 */
import { useMemo, useState } from "preact/hooks";
import { BOT_NAMES } from "../../bots/index.ts";
import { districtOf, neighboursOf, type ShopId } from "../../engine/board.ts";
import { IllegalActionError } from "../../engine/game.ts";
import { MAX_SEED } from "../../engine/rng.ts";
import { findShops } from "../../engine/shops.ts";
import type {
  KeepRequest,
  Observation,
  Placement,
  PlaceRequest,
  RespondRequest,
  Transfer,
} from "../../engine/types.ts";
import { RULES } from "../../rules/index.ts";
import {
  applyPlacements,
  currentIncome,
  positionOf,
  publicMoney,
  seatPlan,
} from "../../valuation/index.ts";
import { GRADE_LABELS, tryCoach } from "../model/coach.ts";
import {
  endValuesText,
  groupTransfers,
  moneyLabel,
  phaseLabel,
  seatLabel,
  shopName,
  yearLabel,
} from "../model/labels.ts";
import type { LoadedReplay } from "../model/load.ts";
import {
  DEFAULT_OPPONENT,
  PlaySession,
  PlaySetupError,
  boardOfObservation,
  emptyLots,
  handOf,
  offerEventsOf,
} from "../model/play.ts";
import { isBoolean, readPref, writePref } from "../prefs.ts";
import { Board, LotInspector } from "./board.tsx";
import { CoachPanel, CoachReportView } from "./coach.tsx";
import { SeatTag, seatClass } from "./common.tsx";
import { ShopChip, ShopIcon, ShopKey, TransferItems } from "./shop-icon.tsx";
import { OfferComposer } from "./composer.tsx";
import { PlaySummaryView } from "./summary.tsx";
import { TradeList } from "./trades.tsx";

const PLAYER_COUNTS = Array.from({ length: RULES.players.max - RULES.players.min + 1 }, (_, i) => RULES.players.min + i);

function messageOf(error: unknown): string {
  if (error instanceof IllegalActionError) return `Engine từ chối: ${error.reasons.join("; ")}.`;
  return error instanceof Error ? error.message : String(error);
}

export interface PlayModeProps {
  /** Opens a replay in the visualizer. */
  readonly onOpenReplay: (loaded: LoadedReplay) => void;
}

export function PlayMode({ onOpenReplay }: PlayModeProps) {
  const [session, setSession] = useState<PlaySession | null>(null);
  // The session is mutable; `turn` counts the human's decisions so every one re-renders and resets the forms.
  const [turn, setTurn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selectedLot, setSelectedLot] = useState<number | null>(null);
  const [keepChosen, setKeepChosen] = useState<readonly number[]>([]);
  const [placeChoice, setPlaceChoice] = useState<Readonly<Record<number, ShopId>>>({});
  const [draft, setDraft] = useState<readonly Transfer[]>([]);
  const [picked, setPicked] = useState<{ lot: number; n: number } | null>(null);
  const [hideOthers, setHideOthers] = useState(() =>
    readPref("play.hideOthersMoney", RULES.tradeRules.moneyIsSecret, isBoolean),
  );

  const resetForms = () => {
    setKeepChosen([]);
    setPlaceChoice({});
    setDraft([]);
    setPicked(null);
    setSelectedLot(null);
  };

  const start = (next: PlaySession) => {
    setSession(next);
    setTurn((t) => t + 1);
    setError(null);
    resetForms();
  };

  const submit = (decision: Parameters<PlaySession["submit"]>[0]) => {
    if (session === null) return;
    try {
      session.submit(decision);
      setError(null);
      resetForms();
    } catch (e) {
      setError(messageOf(e));
    }
    setTurn((t) => t + 1);
  };

  if (session === null) {
    return (
      <main class="play" data-testid="play">
        <PlaySetupForm onStart={start} error={error} onError={setError} />
      </main>
    );
  }

  if (session.finished) {
    return (
      <main class="play" data-testid="play">
        <PlaySummaryView
          session={session}
          onOpenReplay={onOpenReplay}
          onNewGame={() => {
            setSession(null);
            setError(null);
          }}
        />
      </main>
    );
  }

  const request = session.request;
  if (request === null) return null;
  const obs = request.observation;

  const onSelectLot = (lot: number | null) => {
    setSelectedLot(lot);
    if (lot === null) return;
    if (request.kind === "keep" && request.dealt.includes(lot)) {
      setKeepChosen((chosen) => (chosen.includes(lot) ? chosen.filter((l) => l !== lot) : [...chosen, lot]));
    } else if (request.kind === "trade") {
      setPicked((p) => ({ lot, n: (p?.n ?? 0) + 1 }));
    }
  };

  const highlight = new Set<number>();
  if (request.kind === "keep") for (const lot of request.dealt) highlight.add(lot);
  const offerLots = (transfers: readonly Transfer[]) => {
    for (const t of transfers) if (t.kind === "lot") highlight.add(t.lot);
  };
  if (request.kind === "trade") offerLots(draft);
  if (request.kind === "respond") offerLots(request.offer.transfers);
  if (request.kind === "place") for (const lot of Object.keys(placeChoice)) highlight.add(Number(lot));

  return (
    <main class="play" data-testid="play" data-turn={String(turn)}>
      <PlayStatus session={session} obs={obs} kind={request.kind} round={"round" in request ? request.round : null} />
      {error === null ? null : (
        <p class="status error" role="alert" data-testid="play-error">
          {error}
        </p>
      )}
      <div class="play-layout">
        <div class="play-board">
          <PlayBoard
            obs={obs}
            changed={session.changed}
            highlight={highlight}
            selectedLot={selectedLot}
            onSelectLot={onSelectLot}
          />
        </div>
        <div class="play-seats">
          <PlaySeats
            obs={obs}
            seatText={(k) => session.seatText(k)}
            hideOthers={hideOthers}
            onToggleHide={() =>
              setHideOthers((h) => {
                writePref("play.hideOthersMoney", !h);
                return !h;
              })
            }
          />
        </div>
        <div class="play-side">
          {request.kind === "keep" ? (
            <KeepPanel
              request={request}
              chosen={keepChosen}
              onToggle={(lot) =>
                setKeepChosen((c) => (c.includes(lot) ? c.filter((l) => l !== lot) : [...c, lot]))
              }
              onSubmit={() => submit({ kind: "keep", lots: [...keepChosen].sort((a, b) => a - b) })}
            />
          ) : null}
          {request.kind === "trade" ? (
            <>
              <OfferComposer
                key={turn}
                obs={obs}
                seatText={(k) => session.seatText(k)}
                maxParties={request.maxParties}
                draft={draft}
                onDraft={setDraft}
                picked={picked}
                onSend={() => submit({ kind: "trade", offer: { transfers: draft } })}
                onPass={() => submit({ kind: "trade", offer: null })}
              />
              <DraftCoach obs={obs} draft={draft} />
            </>
          ) : null}
          {request.kind === "respond" ? (
            <RespondPanel
              request={request}
              seatText={(k) => session.seatText(k)}
              onAnswer={(accept) => submit({ kind: "respond", accept })}
            />
          ) : null}
          {request.kind === "place" ? (
            <PlacePanel
              request={request}
              choice={placeChoice}
              selectedLot={selectedLot}
              onChoice={setPlaceChoice}
              onSubmit={(placements) => submit({ kind: "place", placements })}
            />
          ) : null}
          <YearLog obs={obs} />
          <CoachHistory session={session} />
        </div>
      </div>
    </main>
  );
}

// ----------------------------------------------------------------------------- setup

function PlaySetupForm({
  onStart,
  error,
  onError,
}: {
  readonly onStart: (session: PlaySession) => void;
  readonly error: string | null;
  readonly onError: (message: string) => void;
}) {
  const [players, setPlayers] = useState(4);
  const [seed, setSeed] = useState("1");
  const [human, setHuman] = useState(0);
  const [bots, setBots] = useState<readonly string[]>(() => new Array<string>(RULES.players.max).fill(DEFAULT_OPPONENT));
  const seat = Math.min(human, players - 1);
  const others = Array.from({ length: players }, (_, k) => k).filter((k) => k !== seat);

  const begin = (event: Event) => {
    event.preventDefault();
    const text = seed.trim();
    if (!/^\d+$/.test(text) || Number(text) > MAX_SEED) {
      onError(`Seed phải là số nguyên từ 0 tới ${MAX_SEED}.`);
      return;
    }
    try {
      onStart(new PlaySession({ players, seed: Number(text), human: seat, bots: others.map((k) => bots[k] as string) }));
    } catch (e) {
      onError(e instanceof PlaySetupError || e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section class="panel play-setup" aria-labelledby="play-setup-title" data-testid="play-setup">
      <div class="panel-head">
        <h2 id="play-setup-title">Ván mới</h2>
      </div>
      <p>
        Bạn ngồi một ghế, bot ngồi các ghế còn lại. Mỗi offer bạn soạn hay nhận được, huấn luyện viên tính giá trị biên,
        G, sàn, trần, giá chia đôi và W của bạn bằng mô-đun định giá, rồi chấm tốt, ổn hay thiệt. Hết ván có trang tổng
        kết. Cùng seed, cùng bot và cùng quyết định thì ra cùng ván.
      </p>
      <form class="sim-form setup-form" onSubmit={begin}>
        <label>
          Số người
          <select value={String(players)} data-testid="play-players" onChange={(e) => setPlayers(Number(e.currentTarget.value))}>
            {PLAYER_COUNTS.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seed
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            size={10}
            value={seed}
            data-testid="play-seed"
            onInput={(e) => setSeed(e.currentTarget.value)}
          />
        </label>
        <label>
          Ghế của bạn
          <select value={String(seat)} data-testid="play-seat" onChange={(e) => setHuman(Number(e.currentTarget.value))}>
            {Array.from({ length: players }, (_, k) => (
              <option key={k} value={String(k)}>
                {seatLabel(k)}
              </option>
            ))}
          </select>
        </label>
        {others.map((k) => (
          <label key={k}>
            Bot {seatLabel(k)}
            <select
              value={bots[k]}
              data-testid={`play-bot-${k}`}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setBots((b) => b.map((name, i) => (i === k ? value : name)));
              }}
            >
              {BOT_NAMES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button type="submit" class="button primary" data-testid="play-start">
          Bắt đầu ván
        </button>
      </form>
      {error === null ? null : (
        <p class="status error" role="alert" data-testid="play-error">
          {error}
        </p>
      )}
      <p class="muted small">
        Ghế đánh số từ 0 như trong replay. Bot heuristic làm theo quy trình của chien-thuat-thuong-luong.md; random chơi
        ngẫu nhiên hợp lệ; parametric là bot chính sách với vector tham số mặc định.
      </p>
    </section>
  );
}

// ----------------------------------------------------------------------------- status, board, seats, log

const REQUEST_TEXT: Readonly<Record<string, string>> = {
  keep: "Chọn thẻ lô để giữ",
  trade: "Lượt giao dịch của bạn",
  respond: "Có offer gửi bạn",
  place: "Đặt ô lên lô trống",
};

function PlayStatus({
  session,
  obs,
  kind,
  round,
}: {
  readonly session: PlaySession;
  readonly obs: Observation;
  readonly kind: string;
  readonly round: number | null;
}) {
  const last = RULES.endOfGame.afterYear;
  return (
    <div
      class="play-status"
      data-testid="play-status"
      data-kind={kind}
      data-year={String(obs.year)}
      data-phase={obs.phase}
      data-round={round === null ? "" : String(round)}
    >
      <strong>{REQUEST_TEXT[kind]}</strong>
      <span>
        Năm {yearLabel(obs.year)} ({obs.year}/{last}), pha {phaseLabel(obs.phase)}
        {round === null ? "" : `, vòng ${round}`}.
      </span>
      <span>
        Bạn là <SeatTag seat={session.human} />, {session.players} người, seed {session.seed}. Tiền của bạn:{" "}
        <b data-testid="my-money">{moneyLabel(obs.money)}</b>.
      </span>
    </div>
  );
}

function PlayBoard({
  obs,
  changed,
  highlight,
  selectedLot,
  onSelectLot,
}: {
  readonly obs: Observation;
  readonly changed: ReadonlySet<number>;
  readonly highlight: ReadonlySet<number>;
  readonly selectedLot: number | null;
  readonly onSelectLot: (lot: number | null) => void;
}) {
  const state = useMemo(() => boardOfObservation(obs), [obs]);
  const shops = useMemo(() => findShops([null, ...state.owner], [null, ...state.shop]), [state]);
  return (
    <section class="panel" aria-labelledby="play-board-title">
      <div class="panel-head">
        <h2 id="play-board-title">Bàn chơi</h2>
        <ul class="legend" aria-label="Chú giải">
          <li>
            <span class="key key-changed" aria-hidden="true" /> đổi từ lượt trước của bạn
          </li>
          <li>
            <span class="key key-focus" aria-hidden="true" /> lô đang bàn tới
          </li>
        </ul>
      </div>
      <Board
        state={state}
        shops={shops}
        changed={changed}
        highlight={highlight}
        selectedLot={selectedLot}
        onSelectLot={onSelectLot}
      />
      <LotInspector lot={selectedLot} state={state} shops={shops} changed={changed} />
      <ShopKey />
    </section>
  );
}

function PlaySeats({
  obs,
  seatText,
  hideOthers,
  onToggleHide,
}: {
  readonly obs: Observation;
  readonly seatText: (seat: number) => string;
  readonly hideOthers: boolean;
  readonly onToggleHide: () => void;
}) {
  // The money of the others as the public history gives it: start, incomes, accepted offers.
  const money = useMemo(() => publicMoney(obs), [obs]);
  const pos = useMemo(() => positionOf(obs), [obs]);
  return (
    <section class="panel players" aria-labelledby="play-seats-title" data-testid="play-seats">
      <div class="panel-head">
        <h2 id="play-seats-title">Người chơi</h2>
        <button type="button" class="toggle" aria-pressed={!hideOthers} data-testid="play-toggle-money" onClick={onToggleHide}>
          {hideOthers ? "Hiện tiền người khác" : "Ẩn tiền người khác"}
        </button>
      </div>
      <ul class="seat-list">
        {Array.from({ length: obs.players }, (_, seat) => {
          const mine = seat === obs.seat;
          const hidden = hideOthers && !mine;
          const lots = obs.lots.filter((l) => l.owner === seat);
          const built = lots.filter((l) => l.shop !== null).length;
          const paid = obs.incomes.reduce((sum, row) => sum + (row[seat] ?? 0), 0);
          const hand = handOf(obs, seat);
          return (
            <li key={seat} class={`seat-card ${seatClass(seat)}`} data-seat={seat}>
              <div class="seat-top">
                <span class={`seat-tag ${seatClass(seat)}`}>
                  <span class="seat-name">
                    <span class="swatch" aria-hidden="true" />
                    {seatText(seat)}
                  </span>
                </span>
                <span
                  class={hidden ? "money hidden" : "money"}
                  data-testid={`play-money-${seat}`}
                  data-value={hidden ? "" : String(mine ? obs.money : money[seat])}
                  title={mine ? undefined : "Suy từ lịch sử công khai: tiền đầu ván, thu nhập, offer đã thành"}
                >
                  {hidden ? "?" : moneyLabel(mine ? obs.money : (money[seat] ?? 0))}
                </span>
              </div>
              <div class="seat-hand">
                {hand.length === 0 ? (
                  <span class="muted">Không có ô trên tay</span>
                ) : (
                  hand.map((h) => <ShopChip key={h.shop} shop={h.shop} count={h.count} />)
                )}
              </div>
              <div class="seat-stats">
                <span>
                  {lots.length} lô: {built} có ô, {lots.length - built} trống
                </span>
                <span>Thu nhập năm hiện tại: {moneyLabel(currentIncome(pos, seat))}</span>
                <span>Đã nhận: {moneyLabel(paid)}</span>
              </div>
            </li>
          );
        })}
      </ul>
      <p class="muted small">
        Chồng thẻ lô còn {obs.deckSize} thẻ, túi còn {Object.values(obs.bag).reduce((a, n) => a + n, 0)} ô. Tiền
        của người khác là bí mật ở bàn thật; ở đây nó suy được từ lịch sử công khai.
      </p>
    </section>
  );
}

function YearLog({ obs }: { readonly obs: Observation }) {
  const events = offerEventsOf(obs.trades, obs.year);
  return (
    <section class="panel" aria-labelledby="play-log-title" data-testid="play-log">
      <div class="panel-head">
        <h2 id="play-log-title">Offer năm {yearLabel(obs.year)}</h2>
      </div>
      <TradeList events={events} showYear={false} />
    </section>
  );
}

function CoachHistory({ session }: { readonly session: PlaySession }) {
  const offers = session.offers;
  if (offers.length === 0) return null;
  return (
    <section class="panel" aria-labelledby="coach-history-title" data-testid="coach-history">
      <div class="panel-head">
        <h2 id="coach-history-title">Huấn luyện viên: các offer của bạn</h2>
      </div>
      <ol class="coach-history" reversed>
        {[...offers].reverse().map((c) => {
          const outcome = session.outcome(c);
          const status = outcome === null ? "đang chờ" : outcome.accepted ? "thành" : "không thành";
          return (
            <li key={c.index} data-testid="coach-history-item" data-index={String(c.index)} data-grade={c.report.grade}>
              <details>
                <summary>
                  Năm {yearLabel(c.year)}, vòng {c.round}: {c.proposer === session.human ? "bạn đề nghị" : `${seatLabel(c.proposer)} đề nghị`},{" "}
                  {status}; mức <b>{GRADE_LABELS[c.report.grade]}</b>
                </summary>
                <CoachReportView report={c.report} />
              </details>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ----------------------------------------------------------------------------- decisions

function KeepPanel({
  request,
  chosen,
  onToggle,
  onSubmit,
}: {
  readonly request: KeepRequest;
  readonly chosen: readonly number[];
  readonly onToggle: (lot: number) => void;
  readonly onSubmit: () => void;
}) {
  const obs = request.observation;
  const mine = new Set(obs.lots.filter((l) => l.owner === obs.seat).map((l) => l.lot));
  return (
    <section class="panel" aria-labelledby="keep-title" data-testid="keep-panel" data-keep={String(request.keep)}>
      <div class="panel-head">
        <h2 id="keep-title">
          Giữ {request.keep} trong {request.dealt.length} thẻ lô
        </h2>
        <span class="muted small">
          Đã chọn {chosen.length}/{request.keep}
        </span>
      </div>
      <p class="muted small">
        Bấm thẻ hoặc bấm lô có viền xanh trên bàn. Thẻ không giữ về chồng và được xáo lại. Lô kề lô của bạn (cùng khu)
        có thể nối thành tiệm.
      </p>
      <div class="chips keep-chips" role="group" aria-label="Thẻ lô được chia">
        {request.dealt.map((lot) => {
          const near = neighboursOf(lot).some((n) => mine.has(n));
          return (
            <button
              key={lot}
              type="button"
              class="chip"
              aria-pressed={chosen.includes(lot)}
              data-keep-lot={lot}
              onClick={() => onToggle(lot)}
            >
              Lô {lot} (khu {districtOf(lot)}){near ? ", kề lô của bạn" : ""}
            </button>
          );
        })}
      </div>
      <div class="action-row">
        <button
          type="button"
          class="button primary"
          disabled={chosen.length !== request.keep}
          data-testid="keep-submit"
          onClick={onSubmit}
        >
          Giữ các lô này
        </button>
      </div>
    </section>
  );
}

function RespondPanel({
  request,
  seatText,
  onAnswer,
}: {
  readonly request: RespondRequest;
  readonly seatText: (seat: number) => string;
  readonly onAnswer: (accept: boolean) => void;
}) {
  const obs = request.observation;
  const coach = useMemo(() => tryCoach(obs, request.offer), [obs, request.offer]);
  const canPay = coach.ok ? coach.report.canPay : true;
  return (
    <>
      <section
        class="panel"
        aria-labelledby="respond-title"
        data-testid="respond-panel"
        data-proposer={String(request.proposer)}
        data-offer={JSON.stringify(request.offer.transfers)}
      >
        <div class="panel-head">
          <h2 id="respond-title">{seatText(request.proposer)} đề nghị</h2>
          <span class="muted small">vòng {request.round}</span>
        </div>
        <ul class="transfers">
          {groupTransfers(request.offer.transfers).map((g) => (
            <li key={`${g.from}-${g.to}`}>
              <SeatTag seat={g.from} /> <span aria-label="đưa cho">→</span> <SeatTag seat={g.to} />:{" "}
              <TransferItems transfers={g.transfers} />
            </li>
          ))}
        </ul>
        {canPay ? null : <p class="warn small">Bạn không đủ tiền để nhận offer này; chỉ từ chối được.</p>}
        <div class="action-row">
          <button
            type="button"
            class="button primary"
            disabled={!canPay}
            data-testid="respond-accept"
            onClick={() => onAnswer(true)}
          >
            Đồng ý
          </button>
          <button type="button" class="button" data-testid="respond-reject" onClick={() => onAnswer(false)}>
            Từ chối
          </button>
        </div>
      </section>
      <CoachPanel result={coach} title="Huấn luyện viên chấm offer này" />
    </>
  );
}

function DraftCoach({ obs, draft }: { readonly obs: Observation; readonly draft: readonly Transfer[] }) {
  const result = useMemo(() => (draft.length === 0 ? null : tryCoach(obs, { transfers: draft })), [obs, draft]);
  return <CoachPanel result={result} title="Huấn luyện viên chấm offer đang soạn" />;
}

function PlacePanel({
  request,
  choice,
  selectedLot,
  onChoice,
  onSubmit,
}: {
  readonly request: PlaceRequest;
  readonly choice: Readonly<Record<number, ShopId>>;
  readonly selectedLot: number | null;
  readonly onChoice: (choice: Readonly<Record<number, ShopId>>) => void;
  readonly onSubmit: (placements: readonly Placement[]) => void;
}) {
  const obs = request.observation;
  const pos = useMemo(() => positionOf(obs), [obs]);
  const best = useMemo(() => seatPlan(pos, obs.seat), [pos, obs.seat]);
  const lots = emptyLots(obs, obs.seat);
  const hand = handOf(obs, obs.seat);
  const placements: Placement[] = Object.entries(choice)
    .map(([lot, shop]) => ({ lot: Number(lot), shop }))
    .sort((a, b) => a.lot - b.lot);
  const used = (shop: ShopId) => placements.filter((p) => p.shop === shop).length;
  let yours: number | null = null;
  let problem: string | null = null;
  try {
    yours = currentIncome(applyPlacements(pos, obs.seat, placements), obs.seat);
  } catch (e) {
    problem = (e as Error).message;
  }
  const now = currentIncome(pos, obs.seat);
  return (
    <section class="panel" aria-labelledby="place-title" data-testid="place-panel">
      <div class="panel-head">
        <h2 id="place-title">Đặt ô lên lô trống của bạn</h2>
      </div>
      {request.lastYear ? (
        <p class="warn small">Năm cuối: {endValuesText().toLowerCase()}, nên ô nào đặt được thì nên đặt.</p>
      ) : (
        <p class="muted small">Ô đã đặt không di chuyển được. Để trống một lô là giữ chỗ chờ ô khác.</p>
      )}
      <p class="small chips-inline" data-testid="place-hand">
        <span>Trên tay (còn/có):</span>
        {hand.length === 0 ? (
          <span>không có ô.</span>
        ) : (
          hand.map((h) => (
            <span key={h.shop} class="place-hand-item" data-shop={h.shop}>
              <ShopChip shop={h.shop} /> {h.count - used(h.shop)}/{h.count}
            </span>
          ))
        )}
      </p>
      {lots.length === 0 ? (
        <p class="muted">Bạn không có lô trống.</p>
      ) : (
        <div class="table-wrap">
          <table class="place-table">
            <tbody>
              {lots.map((lot) => (
                <tr key={lot} class={selectedLot === lot ? "selected" : ""}>
                  <th scope="row">
                    Lô {lot} (khu {districtOf(lot)})
                  </th>
                  <td>
                    <div class="place-choice">
                      <span class="place-icon">{choice[lot] === undefined ? null : <ShopIcon shop={choice[lot]} />}</span>
                      <select
                        value={choice[lot] ?? ""}
                        data-testid={`place-lot-${lot}`}
                        disabled={hand.length === 0}
                        onChange={(e) => {
                          const value = e.currentTarget.value;
                          const next: Record<number, ShopId> = { ...choice };
                          if (value === "") delete next[lot];
                          else next[lot] = value;
                          onChoice(next);
                        }}
                      >
                        <option value="">để trống</option>
                        {hand.map((h) => (
                          <option key={h.shop} value={h.shop}>
                            {shopName(h.shop)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p
        class="small"
        data-testid="place-income"
        data-now={String(now)}
        data-yours={yours === null ? "" : String(yours)}
        data-best={String(best.income)}
      >
        Thu nhập năm: hiện {moneyLabel(now)}; theo cách đặt của bạn{" "}
        {yours === null ? `chưa tính được (${problem})` : moneyLabel(yours)}; phương án tốt nhất {moneyLabel(best.income)}
        {best.exact ? "" : " (gần đúng)"}.
      </p>
      <div class="action-row">
        <button
          type="button"
          class="button"
          data-testid="place-best"
          onClick={() => onChoice(Object.fromEntries(best.placements.map((p) => [p.lot, p.shop])))}
        >
          Điền phương án tốt nhất
        </button>
        <button type="button" class="button" data-testid="place-clear" onClick={() => onChoice({})}>
          Không đặt gì
        </button>
        <button type="button" class="button primary" data-testid="place-submit" onClick={() => onSubmit(placements)}>
          Đặt ô
        </button>
      </div>
    </section>
  );
}
