/**
 * Getting a replay into the visualizer: from the text of a replay file, or by playing a game in the browser with
 * the engine and the named bots, exactly as npm run sim does. Every replay is checked twice: its shape by
 * `parseReplay`, then by `replayGame`, which plays it back through the engine. A replay that has the right shape
 * but does not play back is still shown, with the reason, since its snapshots are enough to draw it. Pure: no DOM.
 */
import { BOT_NAMES, botSeat } from "../../bots/index.ts";
import { runGame } from "../../engine/agent.ts";
import { LOT_COUNT } from "../../engine/board.ts";
import { isSeed } from "../../engine/rng.ts";
import { replayGame } from "../../replay/replay.ts";
import { parseReplay, type Replay } from "../../replay/schema.ts";
import { serializeReplay } from "../../replay/serialize.ts";
import { RULES } from "../../rules/index.ts";
import { buildTimeline, type Frame } from "./timeline.ts";

export type PlaybackCheck = { readonly ok: true } | { readonly ok: false; readonly message: string };

export interface LoadedReplay {
  readonly replay: Replay;
  readonly frames: readonly Frame[];
  /** Where the replay came from, for the status line. */
  readonly source: string;
  /** File name to save the replay under. */
  readonly fileName: string;
  /** Whether the engine plays the replay back exactly. */
  readonly check: PlaybackCheck;
}

/** A replay the visualizer cannot show: not JSON, not a replay, or drawn on another board. */
export class LoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoadError";
  }
}

/** Checks and frames a parsed JSON value. Throws `LoadError` when it cannot be shown. */
export function loadReplay(raw: unknown, source: string, fileName = source): LoadedReplay {
  let replay: Replay;
  try {
    replay = parseReplay(raw, source);
  } catch (error) {
    throw new LoadError((error as Error).message);
  }
  for (const e of replay.events) {
    if (e.type === "phase_end" && (e.state.owner.length !== LOT_COUNT || e.state.shop.length !== LOT_COUNT)) {
      throw new LoadError(
        `${source}: trạng thái năm ${e.year} có ${e.state.owner.length} lô, bàn theo rules.json có ${LOT_COUNT} lô`,
      );
    }
  }
  let check: PlaybackCheck;
  try {
    replayGame(raw, source);
    check = { ok: true };
  } catch (error) {
    check = { ok: false, message: (error as Error).message };
  }
  return { replay, frames: buildTimeline(replay), source, fileName, check };
}

/** Loads the text of a replay file. Throws `LoadError`. */
export function loadReplayText(text: string, source: string): LoadedReplay {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new LoadError(`${source} không phải JSON: ${(error as Error).message}`);
  }
  return loadReplay(raw, source);
}

/**
 * Bot names for a game of `players` seats from a comma-separated list, as `--bots` of npm run sim takes it: one
 * name for every seat, or one per seat. Throws `LoadError` for a wrong count or an unknown name.
 */
export function parseBots(text: string, players: number): string[] {
  let names = text
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n.length > 0);
  if (names.length === 0) names = ["random"];
  if (names.length === 1) names = new Array<string>(players).fill(names[0] as string);
  if (names.length !== players) throw new LoadError(`có ${names.length} tên bot nhưng ván có ${players} người`);
  const unknown = names.filter((n) => !BOT_NAMES.includes(n));
  if (unknown.length > 0) throw new LoadError(`không có bot ${unknown.join(", ")}; có: ${BOT_NAMES.join(", ")}`);
  return names;
}

export interface SimulateOptions {
  readonly players: number;
  readonly seed: number;
  /** One bot name for every seat, or one per seat. */
  readonly bots: readonly string[];
}

/**
 * Plays one game in the browser with the engine and the named bots. With the same players, seed and bots it gives
 * the very replay npm run sim -- --players P --games 1 --seed S --bots ... writes.
 */
export function simulateReplay({ players, seed, bots }: SimulateOptions): LoadedReplay {
  if (!Number.isInteger(players) || players < RULES.players.min || players > RULES.players.max) {
    throw new LoadError(`số người phải từ ${RULES.players.min} tới ${RULES.players.max}`);
  }
  if (!isSeed(seed)) throw new LoadError("seed phải là số nguyên từ 0 tới 4294967295");
  const names = parseBots(bots.join(","), players);
  const run = runGame({ players, seed }, names.map(botSeat));
  const text = serializeReplay(run.replay);
  const botText = new Set(names).size === 1 ? (names[0] as string) : names.join(",");
  const loaded = loadReplayText(text, `mô phỏng ${players} người, seed ${seed}, bot ${botText}`);
  return { ...loaded, fileName: `${players}p-seed${seed}.replay.json` };
}
