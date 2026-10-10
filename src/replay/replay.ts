/**
 * Plays a replay back through the engine.
 *
 * The engine runs again from the replay's config and seed, so the building cards and tiles come from the same
 * random streams; every decision is taken from the replay's events and checked by the engine like any live
 * decision. The game it rebuilds must give the very same replay, event for event: the chance events, the
 * snapshots after each phase, the income and the result. Browser-safe: no Node API.
 */
import { Game, type ResolvedGameConfig } from "../engine/game.ts";
import { RULES_FINGERPRINT } from "../engine/fingerprint.ts";
import { RULES } from "../rules/index.ts";
import type { Decision, GameResult } from "../engine/types.ts";
import type { GameState } from "../engine/observation.ts";
import { parseReplay, type Replay } from "./schema.ts";
import { serializeReplay } from "./serialize.ts";

/** A replay the engine cannot reproduce: other rules, an illegal decision, or an event that does not match. */
export class ReplayMismatchError extends Error {
  /** Index in `events` of the first event that does not match, or -1 when the problem is not one event. */
  readonly eventIndex: number;

  constructor(message: string, eventIndex = -1) {
    super(message);
    this.name = "ReplayMismatchError";
    this.eventIndex = eventIndex;
  }
}

export interface ReplayCheck {
  readonly config: ResolvedGameConfig;
  readonly result: GameResult;
  /** God view of the rebuilt game at the end. */
  readonly state: GameState;
}

/** The decisions of every seat, in the order the engine asks for them. */
function decisionsBySeat(replay: Replay): Decision[][] {
  const queues: Decision[][] = replay.seats.map(() => []);
  const push = (seat: number, decision: Decision) => {
    const queue = queues[seat];
    if (queue === undefined) throw new ReplayMismatchError(`replay có quyết định của ghế ${seat}, ván chỉ có ${queues.length} ghế`);
    queue.push(decision);
  };
  for (const e of replay.events) {
    switch (e.type) {
      case "keep":
        push(e.seat, { kind: "keep", lots: e.kept });
        break;
      case "pass":
        push(e.seat, { kind: "trade", offer: null });
        break;
      case "offer":
        push(e.seat, { kind: "trade", offer: { transfers: e.transfers } });
        for (const r of e.responses) push(r.seat, { kind: "respond", accept: r.accept });
        break;
      case "place":
        push(e.seat, { kind: "place", placements: e.placements });
        break;
      default:
        break;
    }
  }
  return queues;
}

function firstDifference(a: readonly unknown[], b: readonly unknown[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  return -1;
}

/**
 * Replays `raw` (a parsed replay JSON value) and returns the final state and result. Throws `ReplayFormatError`
 * for a value that is not a replay and `ReplayMismatchError` when the engine does not reproduce it exactly.
 */
export function replayGame(raw: unknown, source = "replay"): ReplayCheck {
  const replay = parseReplay(raw, source);
  if (replay.rules.spec_version !== RULES.specVersion || replay.rules.fingerprint !== RULES_FINGERPRINT) {
    throw new ReplayMismatchError(
      `${source} được ghi với luật khác (spec_version ${replay.rules.spec_version}, vân tay ${replay.rules.fingerprint}); ` +
        `luật đang nạp là spec_version ${RULES.specVersion}, vân tay ${RULES_FINGERPRINT}`,
    );
  }
  const { players, seed, trade } = replay.config;
  let game: Game;
  try {
    game = new Game(
      { players, seed, maxTradeRounds: trade.max_rounds, maxOfferParties: trade.max_parties },
      replay.seats.map((s) => s.bot),
    );
  } catch (error) {
    throw new ReplayMismatchError(`${source}: config không dựng được ván: ${(error as Error).message}`);
  }

  const queues = decisionsBySeat(replay);
  const used = queues.map(() => 0);
  for (let request = game.request; request !== null; request = game.request) {
    const seat = request.seat;
    const decision = queues[seat]?.[used[seat] as number];
    if (decision === undefined || decision.kind !== request.kind) {
      throw new ReplayMismatchError(
        `${source}: engine hỏi ghế ${seat} quyết định ${request.kind} năm ${request.observation.year}, ` +
          `replay ${decision === undefined ? "không còn quyết định nào của ghế này" : `có quyết định ${decision.kind}`}`,
      );
    }
    used[seat] = (used[seat] as number) + 1;
    try {
      game.submit(decision);
    } catch (error) {
      throw new ReplayMismatchError(`${source}: ${(error as Error).message}`);
    }
  }
  const leftover = queues.findIndex((q, seat) => q.length !== used[seat]);
  if (leftover >= 0) throw new ReplayMismatchError(`${source}: ghế ${leftover} còn quyết định thừa sau khi ván hết`);

  const rebuilt = game.toReplay();
  if (serializeReplay(rebuilt) !== serializeReplay(replay)) {
    const index = firstDifference(rebuilt.events, replay.events);
    if (index >= 0) {
      throw new ReplayMismatchError(
        `${source}: sự kiện ${index} khác khi phát lại; replay ghi ${JSON.stringify(replay.events[index])}, ` +
          `engine ra ${JSON.stringify(rebuilt.events[index])}`,
        index,
      );
    }
    throw new ReplayMismatchError(
      `${source}: kết quả khác khi phát lại; replay ghi ${JSON.stringify(replay.result)}, engine ra ${JSON.stringify(rebuilt.result)}`,
    );
  }
  return { config: game.config, result: game.result as GameResult, state: game.state };
}
