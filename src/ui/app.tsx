/**
 * The page shell and its modes, picked by the URL hash so they also work from a file opened from disk. The replay
 * visualizer (#xem, the default): load or simulate a replay, step through it by phase and year, and read the board,
 * the seats, the events of each phase, the trade log and the income of every shop. Play against the bots with the
 * coach (#choi): see components/play.tsx. The exercises (#bai-tap): see components/drills.tsx.
 */
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { RULES } from "../rules/index.ts";
import { Board, LotInspector } from "./components/board.tsx";
import { ShopKey } from "./components/shop-icon.tsx";
import { DrillsMode } from "./components/drills.tsx";
import { IncomePanel, shopKey, type ShopRow } from "./components/income.tsx";
import { Loader, readReplayFile } from "./components/loader.tsx";
import { PhasePanel } from "./components/phase.tsx";
import { PlayMode } from "./components/play.tsx";
import { Players } from "./components/players.tsx";
import { ResultCard } from "./components/result.tsx";
import { TradeList, tradeSummary } from "./components/trades.tsx";
import { TimelineBar, TimelineJumps } from "./components/timeline.tsx";
import type { LoadedReplay } from "./model/load.ts";
import { yearLabel } from "./model/labels.ts";
import { isFinal, seatViews, shopsOf, stepYear, tradeEvents, type Frame } from "./model/timeline.ts";
import { isBoolean, isSeatNumber, readPref, writePref } from "./prefs.ts";

type Tab = "phase" | "trades" | "income";
const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: "phase", label: "Pha này" },
  { id: "trades", label: "Giao dịch" },
  { id: "income", label: "Thu nhập" },
];
const PLAY_INTERVAL_MS = 900;

type Mode = "replay" | "play" | "drills";
const MODES: readonly { readonly id: Mode; readonly hash: string; readonly label: string; readonly about: string }[] = [
  {
    id: "replay",
    hash: "#xem",
    label: "Xem replay",
    about: "Xem lại ván: nạp replay hoặc mô phỏng từ seed bằng chính engine của lab.",
  },
  {
    id: "play",
    hash: "#choi",
    label: "Chơi với bot",
    about: "Chơi một ghế với bot; huấn luyện viên chấm từng offer bằng mô-đun định giá, hết ván có tổng kết.",
  },
  {
    id: "drills",
    hash: "#bai-tap",
    label: "Bài tập",
    about: "Bài tập tính nhanh trên trạng thái ván thật: giá trị biên, G, sàn, trần, giá chia đôi, giá mở, chỗ đặt ô.",
  },
];

function modeOfHash(hash: string): Mode {
  return MODES.find((m) => m.hash === hash)?.id ?? "replay";
}

export function App() {
  const [mode, setMode] = useState<Mode>(() => modeOfHash(globalThis.location?.hash ?? ""));
  // The exercises stay mounted once opened, so a round and its timer survive a look at a replay.
  const [drillsOpened, setDrillsOpened] = useState(mode === "drills");
  // So does a game in play.
  const [playOpened, setPlayOpened] = useState(mode === "play");
  const [loaded, setLoaded] = useState<LoadedReplay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>("phase");
  const [tradeScope, setTradeScope] = useState<"year" | "game">("year");
  const [selectedLot, setSelectedLot] = useState<number | null>(null);
  const [selectedShop, setSelectedShop] = useState<ShopRow | null>(null);
  const [perspective, setPerspective] = useState(() => readPref("perspective", 0, isSeatNumber));
  const [hideOthers, setHideOthers] = useState(() =>
    readPref("hideOthersMoney", RULES.tradeRules.moneyIsSecret, isBoolean),
  );

  const frames = loaded?.frames ?? [];
  const last = Math.max(0, frames.length - 1);
  const frame: Frame | undefined = frames[Math.min(index, last)];

  const go = (target: number) => {
    setIndex(Math.max(0, Math.min(last, target)));
    setSelectedShop(null);
  };

  const onLoaded = (next: LoadedReplay) => {
    setLoaded(next);
    setError(null);
    setIndex(0);
    setPlaying(false);
    setSelectedLot(null);
    setSelectedShop(null);
    if (perspective >= next.replay.config.players) setPerspective(0);
  };

  // Autoplay: one phase per tick, stopping on the last frame.
  useEffect(() => {
    if (!playing) return undefined;
    if (index >= last) {
      setPlaying(false);
      return undefined;
    }
    const timer = setTimeout(() => setIndex((i) => Math.min(last, i + 1)), PLAY_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [playing, index, last]);

  useEffect(() => {
    const onHash = () => {
      const next = modeOfHash(window.location.hash);
      setMode(next);
      if (next === "drills") setDrillsOpened(true);
      if (next === "play") setPlayOpened(true);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Window listeners are registered once and read the latest render through this ref: a key pressed right after a
  // render must not see the frame of the render before (effects re-run only after paint).
  const latest = useRef({ frames, index: frame?.index ?? 0, last, onLoaded, mode });
  latest.current = { frames, index: frame?.index ?? 0, last, onLoaded, mode };

  // Keyboard: arrows step by phase, shift+arrows by year, Home and End jump to the ends.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { frames: all, index: at, last: end, mode: now } = latest.current;
      if (now !== "replay" || all.length === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && target.closest("input, select, textarea, [contenteditable]") !== null) return;
      let next: number | null = null;
      if (event.key === "ArrowRight") next = event.shiftKey ? stepYear(all, at, 1) : at + 1;
      else if (event.key === "ArrowLeft") next = event.shiftKey ? stepYear(all, at, -1) : at - 1;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = end;
      if (next === null) return;
      event.preventDefault();
      setPlaying(false);
      setIndex(Math.max(0, Math.min(end, next)));
      setSelectedShop(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Dropping a replay file anywhere on the page loads it.
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      const file = event.dataTransfer?.files[0];
      if (file === undefined) return;
      event.preventDefault();
      // A replay dropped on the exercises opens in the visualizer.
      if (latest.current.mode !== "replay") window.location.hash = "#xem";
      readReplayFile(file).then(
        (next) => latest.current.onLoaded(next),
        (err: unknown) => setError(err instanceof Error ? err.message : String(err)),
      );
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const shops = useMemo(() => (frame === undefined ? [] : shopsOf(frame.state)), [frame]);
  const highlight = useMemo(() => {
    if (selectedShop !== null) return new Set(selectedShop.lots);
    if (selectedLot === null) return new Set<number>();
    const group = shops.find((s) => s.lots.includes(selectedLot));
    return new Set(group?.lots ?? [selectedLot]);
  }, [selectedShop, selectedLot, shops]);

  const choosePerspective = (seat: number) => {
    setPerspective(seat);
    writePref("perspective", seat);
  };
  const toggleHide = () => {
    setHideOthers((h) => {
      writePref("hideOthersMoney", !h);
      return !h;
    });
  };

  return (
    <div class="app">
      <header class="top">
        <div class="brand">
          <h1>Chinatown Lab</h1>
          <nav class="modes" aria-label="Chế độ">
            {MODES.map((m) => (
              <a
                key={m.id}
                href={m.hash}
                class="mode-link"
                aria-current={mode === m.id ? "page" : undefined}
                data-testid={`mode-${m.id}`}
              >
                {m.label}
              </a>
            ))}
          </nav>
          <p class="muted">{MODES.find((m) => m.id === mode)?.about}</p>
        </div>
        {mode === "replay" ? <Loader loaded={loaded} error={error} onLoaded={onLoaded} onError={setError} /> : null}
      </header>

      {playOpened ? (
        <div hidden={mode !== "play"}>
          <PlayMode
            onOpenReplay={(next) => {
              onLoaded(next);
              window.location.hash = "#xem";
            }}
          />
        </div>
      ) : null}
      {drillsOpened ? (
        <div hidden={mode !== "drills"}>
          <DrillsMode active={mode === "drills"} />
        </div>
      ) : null}
      {mode !== "replay" ? null : loaded === null || frame === undefined ? (
        <main class="empty">
          <p>
            Chưa có replay. Chọn một file <code>*.replay.json</code> (ví dụ do <code>npm run sim -- --out</code> ghi), hoặc
            bấm Mô phỏng để chơi một ván {RULES.players.min} tới {RULES.players.max} người ngay trong trình duyệt.
          </p>
        </main>
      ) : (
        <>
          <TimelineBar
            frames={frames}
            index={frame.index}
            playing={playing}
            onGo={(i) => {
              setPlaying(false);
              go(i);
            }}
            onTogglePlay={() => setPlaying((p) => !p)}
          />
          <TimelineJumps
            frames={frames}
            index={frame.index}
            onGo={(i) => {
              setPlaying(false);
              go(i);
            }}
          />
          <main class="layout">
            <div class="col-board">
              {isFinal(frames, frame) ? <ResultCard replay={loaded.replay} /> : null}
              <section class="panel" aria-labelledby="board-title">
                <div class="panel-head">
                  <h2 id="board-title">Bàn chơi</h2>
                  <Legend />
                </div>
                <Board
                  state={frame.state}
                  shops={shops}
                  changed={frame.changed}
                  highlight={highlight}
                  selectedLot={selectedLot}
                  onSelectLot={(lot) => {
                    setSelectedLot(lot);
                    setSelectedShop(null);
                  }}
                />
                <LotInspector lot={selectedLot} state={frame.state} shops={shops} changed={frame.changed} />
                <ShopKey />
                {RULES.board.verifiedAgainstPhysicalBoard ? null : (
                  <p class="muted small">Lưới bàn đọc từ ảnh chụp, chưa đối chiếu với bàn thật (xem rules.json).</p>
                )}
              </section>
            </div>
            <div class="col-side">
              <Players
                views={seatViews(loaded.replay, frame)}
                perspective={perspective}
                hideOthers={hideOthers}
                deck={frame.state.deck}
                bag={frame.state.bag}
                onPerspective={choosePerspective}
                onToggleHide={toggleHide}
              />
              <section class="panel tabs-panel">
                <div class="tabs" role="tablist" aria-label="Chi tiết">
                  {TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      id={`tab-${t.id}`}
                      aria-selected={tab === t.id}
                      aria-controls={tab === t.id ? `tabpanel-${t.id}` : undefined}
                      class="tab"
                      data-testid={`tab-${t.id}`}
                      onClick={() => setTab(t.id)}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`} class="tab-body">
                  {tab === "phase" ? (
                    <PhasePanel
                      replay={loaded.replay}
                      frames={frames}
                      frame={frame}
                      perspective={perspective}
                      hideOthers={hideOthers}
                    />
                  ) : null}
                  {tab === "trades" ? (
                    <TradesTab frame={frame} loaded={loaded} scope={tradeScope} onScope={setTradeScope} />
                  ) : null}
                  {tab === "income" ? (
                    <IncomePanel
                      replay={loaded.replay}
                      frame={frame}
                      shopsNow={shops}
                      selected={selectedShop === null ? null : shopKey(selectedShop)}
                      onSelect={(row) => {
                        setSelectedShop(row);
                        setSelectedLot(null);
                      }}
                    />
                  ) : null}
                </div>
              </section>
            </div>
          </main>
        </>
      )}
    </div>
  );
}

function TradesTab({
  frame,
  loaded,
  scope,
  onScope,
}: {
  readonly frame: Frame;
  readonly loaded: LoadedReplay;
  readonly scope: "year" | "game";
  readonly onScope: (scope: "year" | "game") => void;
}) {
  const events = frame.year === 0 ? [] : tradeEvents(loaded.replay, frame, scope);
  return (
    <div class="trades">
      <div class="segmented" role="group" aria-label="Phạm vi nhật ký">
        <button type="button" aria-pressed={scope === "year"} onClick={() => onScope("year")}>
          {frame.year === 0 ? "Năm này" : `Năm ${yearLabel(frame.year)}`}
        </button>
        <button type="button" aria-pressed={scope === "game"} onClick={() => onScope("game")}>
          Cả ván tới lúc này
        </button>
      </div>
      <p class="muted small">{tradeSummary(events)}.</p>
      <TradeList events={events} showYear={scope === "game"} />
    </div>
  );
}

function Legend() {
  return (
    <ul class="legend" aria-label="Chú giải">
      <li>
        <span class="key key-complete" aria-hidden="true" /> tiệm có phần đủ cỡ
      </li>
      <li>
        <span class="key key-changed" aria-hidden="true" /> đổi trong pha này
      </li>
    </ul>
  );
}
