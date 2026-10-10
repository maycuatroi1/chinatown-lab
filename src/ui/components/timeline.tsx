/**
 * Moving through a replay: buttons by phase and by year, a slider over every frame, and chips that jump to a
 * year or to a phase of the current year.
 */
import { RULES, type Phase } from "../../rules/index.ts";
import { phaseLabel, yearLabel } from "../model/labels.ts";
import { frameOf, stepYear, yearsOf, type Frame } from "../model/timeline.ts";

export interface TimelineProps {
  readonly frames: readonly Frame[];
  readonly index: number;
  readonly playing: boolean;
  readonly onGo: (index: number) => void;
  readonly onTogglePlay: () => void;
}

const ICONS = {
  first: "M5 4h2v16H5zM19 4v16L8 12z",
  prevYear: "M12 4v16L2 12zM22 4v16L12 12z",
  prev: "M17 4v16L6 12z",
  play: "M7 4v16l13-8z",
  pause: "M6 4h4v16H6zM14 4h4v16h-4z",
  next: "M7 4v16l11-8z",
  nextYear: "M2 4v16l10-8zM12 4v16l10-8z",
  last: "M17 4h2v16h-2zM5 4v16l11-8z",
} as const;

function Icon({ d }: { readonly d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" class="icon">
      <path d={d} />
    </svg>
  );
}

export function frameTitle(frame: Frame): string {
  return frame.phase === "start" ? phaseLabel("start") : `${yearLabel(frame.year)}: ${phaseLabel(frame.phase)}`;
}

function frameDetail(frame: Frame, frames: readonly Frame[]): string {
  const position = `khung ${frame.index}/${frames.length - 1}`;
  if (frame.phase === "start") return `chưa vào năm 1; ${position}`;
  const phase = RULES.phases.indexOf(frame.phase) + 1;
  return `năm ${frame.year}/${RULES.years.count}, pha ${phase}/${RULES.phases.length}; ${position}`;
}

/** The transport buttons, the frame label and the slider; the app keeps this bar stuck to the top while scrolling. */
export function TimelineBar({ frames, index, playing, onGo, onTogglePlay }: TimelineProps) {
  const frame = frames[index] as Frame;
  const last = frames.length - 1;
  const button = (key: keyof typeof ICONS, label: string, target: number, testId: string) => (
    <button type="button" class="icon-button" aria-label={label} title={label} data-testid={testId} disabled={target === index} onClick={() => onGo(target)}>
      <Icon d={ICONS[key]} />
    </button>
  );
  return (
    <section class="timeline" aria-label="Tua replay" data-testid="timeline">
      <div class="transport">
        <div class="buttons">
          {button("first", "Về đầu ván", 0, "first")}
          {button("prevYear", "Lùi một năm", stepYear(frames, index, -1), "prev-year")}
          {button("prev", "Lùi một pha", Math.max(0, index - 1), "prev")}
          <button
            type="button"
            class="icon-button play"
            aria-label={playing ? "Dừng tự chạy" : "Tự chạy từng pha"}
            title={playing ? "Dừng tự chạy" : "Tự chạy từng pha"}
            aria-pressed={playing}
            data-testid="play"
            disabled={!playing && index === last}
            onClick={onTogglePlay}
          >
            <Icon d={playing ? ICONS.pause : ICONS.play} />
          </button>
          {button("next", "Tới một pha", Math.min(last, index + 1), "next")}
          {button("nextYear", "Tới một năm", stepYear(frames, index, 1), "next-year")}
          {button("last", "Tới cuối ván", last, "last")}
        </div>
        <div
          class="frame-label"
          aria-live="polite"
          data-testid="frame-label"
          data-year={frame.year}
          data-phase={frame.phase}
          data-index={frame.index}
        >
          <strong>{frameTitle(frame)}</strong>
          <span class="muted small">{frameDetail(frame, frames)}</span>
        </div>
      </div>
      <input
        type="range"
        class="scrubber"
        min={0}
        max={last}
        step={1}
        value={index}
        aria-label="Vị trí trong ván"
        aria-valuetext={frameTitle(frame)}
        data-testid="scrubber"
        onInput={(e) => onGo(Number(e.currentTarget.value))}
      />
    </section>
  );
}

/** Chips that jump to a year (keeping the phase) or to a phase of the current year. */
export function TimelineJumps({ frames, index, onGo }: Pick<TimelineProps, "frames" | "index" | "onGo">) {
  const frame = frames[index] as Frame;
  const phaseForJump: Phase = frame.phase === "start" ? (RULES.phases[0] as Phase) : frame.phase;
  return (
    <nav class="jumps" aria-label="Nhảy tới năm hoặc pha">
      <div class="chips" role="group" aria-label="Chọn năm">
        {yearsOf(frames).map((year) => (
          <button
            key={year}
            type="button"
            class="chip"
            aria-pressed={frame.year === year}
            onClick={() => {
              const target = frameOf(frames, year, phaseForJump);
              onGo(target >= 0 ? target : index);
            }}
          >
            {yearLabel(year)}
          </button>
        ))}
      </div>
      <div class="chips" role="group" aria-label="Chọn pha trong năm">
        {RULES.phases.map((phase) => {
          const target = frameOf(frames, Math.max(1, frame.year), phase);
          return (
            <button
              key={phase}
              type="button"
              class="chip"
              aria-pressed={frame.phase === phase}
              disabled={target < 0}
              onClick={() => onGo(target)}
            >
              {phaseLabel(phase)}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
