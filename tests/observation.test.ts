import { describe, expect, it } from "vitest";
import { decide, type Agent } from "../src/engine/agent.ts";
import { LOT_COUNT } from "../src/engine/board.ts";
import { Game } from "../src/engine/game.ts";
import { observe, type GameState } from "../src/engine/observation.ts";
import { Rng, STREAM } from "../src/engine/rng.ts";
import type { DecisionRequest } from "../src/engine/types.ts";
import { createRandomBot } from "../src/bots/random.ts";
import { RULES } from "../src/rules/index.ts";
import { range } from "./helpers.ts";

const OBSERVATION_KEYS = ["bag", "deckSize", "hands", "incomes", "lots", "money", "phase", "players", "seat", "trades", "year"];
const REQUEST_KEYS: Record<DecisionRequest["kind"], string[]> = {
  keep: ["dealt", "keep", "kind", "observation", "seat"],
  trade: ["kind", "maxParties", "maxRounds", "observation", "round", "seat"],
  respond: ["kind", "observation", "offer", "proposer", "round", "seat"],
  place: ["kind", "lastYear", "observation", "seat"],
};

/**
 * A copy of `state` that differs from it only in what `seat` must not know: the money of the other seats, the
 * cards dealt to the other seats (where discarded cards are until they go back), and the order and content of
 * the deck and the order of the bag.
 */
function withOtherSecrets(state: GameState, seat: number, rng: Rng): GameState {
  const s = structuredClone(state) as GameState;
  s.money = s.money.map((m, k) => (k === seat ? m : m + 1000 * (k + 1)));
  const spare = rng.shuffle([...s.deck]);
  s.dealt = s.dealt.map((hand, k) => {
    if (k === seat || hand === null) return hand;
    return hand.map((lot) => spare.pop() ?? lot);
  });
  s.deck = rng.shuffle(s.deck.map((lot) => (lot % LOT_COUNT) + 1));
  s.bag = rng.shuffle([...s.bag]);
  return s;
}

/** Plays a game with random bots, calling `check` before each decision. */
function playChecking(players: number, seed: number, check: (game: Game, request: DecisionRequest) => void): void {
  const game = new Game({ players, seed }, range(1, players).map(() => "random"));
  const agents: Agent[] = range(0, players - 1).map((seat) =>
    createRandomBot({ seat, players, rng: Rng.create(seed, STREAM.bot + seat) }),
  );
  for (let r = game.request; r !== null; r = game.request) {
    check(game, r);
    game.submit(decide(agents[r.seat] as Agent, r));
  }
}

describe("observation", () => {
  it("holds only public information and the seat's own money", () => {
    playChecking(4, 21, (game, r) => {
      expect(Object.keys(r).sort()).toEqual(REQUEST_KEYS[r.kind]);
      const obs = r.observation;
      expect(Object.keys(obs).sort()).toEqual(OBSERVATION_KEYS);
      expect(obs.seat).toBe(r.seat);
      expect(obs.money).toBe(game.state.money[r.seat]);
      expect(typeof obs.money).toBe("number");
    });
  });

  it("does not change when only the hidden information of other seats changes", () => {
    for (const players of range(RULES.players.min, RULES.players.max)) {
      const rng = Rng.create(players, 999);
      let checked = 0;
      playChecking(players, 30 + players, (game, r) => {
        const own = observe(game.state, r.seat);
        expect(own, "quan sát dựng lại từ trạng thái trùng quan sát engine đưa").toEqual(r.observation);
        expect(observe(withOtherSecrets(game.state, r.seat, rng), r.seat)).toEqual(own);
        checked++;
      });
      expect(checked).toBeGreaterThan(50);
    }
  });

  it("shows a seat only its own dealt cards when it chooses what to keep", () => {
    let keeps = 0;
    playChecking(5, 3, (game, r) => {
      if (r.kind !== "keep") return;
      keeps++;
      expect(r.dealt).toEqual(game.state.dealt[r.seat]);
      // Swapping the cards dealt to every other seat leaves the observation as it was.
      const swapped = structuredClone(game.state) as GameState;
      swapped.dealt = swapped.dealt.map((hand, k) => (k === r.seat || hand === null ? hand : hand.map(() => 0)));
      expect(observe(swapped, r.seat)).toEqual(r.observation);
    });
    expect(keeps).toBe(5 * RULES.endOfGame.afterYear);
  });

  it("is frozen, so a bot cannot change the game through it", () => {
    playChecking(3, 5, (_game, r) => {
      const obs = r.observation;
      expect(() => {
        (obs as { money: number }).money = 1e6;
      }).toThrow(TypeError);
      expect(() => {
        (obs.lots[0] as { owner: number | null }).owner = r.seat;
      }).toThrow(TypeError);
      expect(() => {
        (obs.hands[0] as Record<string, number>)[RULES.shopTypes[0]?.id as string] = 99;
      }).toThrow(TypeError);
    });
  });

  it("counts the bag from the tiles drawn, which everyone has seen", () => {
    playChecking(4, 8, (_game, r) => {
      const obs = r.observation;
      for (const t of RULES.shopTypes) {
        const inHands = obs.hands.reduce((a, h) => a + (h[t.id] ?? 0), 0);
        const onBoard = obs.lots.filter((l) => l.shop === t.id).length;
        expect(obs.bag[t.id], t.id).toBe(t.copies - inHands - onBoard);
      }
    });
  });
});
