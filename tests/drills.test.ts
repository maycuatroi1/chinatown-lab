/**
 * The exercises: drills come from positions of real games, their answers are what the valuation module says about
 * those positions, the same seed gives the same drill, and the Leitner progress schedules, records and stores
 * answers, also when storage is missing or throws.
 */
import { describe, expect, it } from "vitest";
import { decide, type Agent } from "../src/engine/agent.ts";
import { SHOP_IDS } from "../src/engine/board.ts";
import { Game } from "../src/engine/game.ts";
import { Rng, STREAM, mixSeed } from "../src/engine/rng.ts";
import type { Observation } from "../src/engine/types.ts";
import { createRandomBot } from "../src/bots/random.ts";
import { RULES } from "../src/rules/index.ts";
import {
  Rational,
  applyPlacements,
  currentIncome,
  dealPricesOf,
  itemValue,
  openingFor,
  positionOf,
  potentialIncome,
  remainingOf,
  seatPlan,
  transferValue,
} from "../src/valuation/index.ts";
import {
  DRILL_KINDS,
  answerText,
  boardOf,
  drillShop,
  generateDrill,
  grade,
  numberText,
  observationAt,
  parseAnswer,
  type Drill,
  type DrillKind,
} from "../src/ui/model/drill.ts";
import {
  BOX_COUNT,
  BOX_INTERVALS,
  STORAGE_KEY,
  boxesOf,
  freshProgress,
  loadProgress,
  newQuestionSeed,
  nextQuestion,
  parseProgress,
  recordAnswer,
  saveProgress,
  totalsOf,
  withBase,
  type DrillProgress,
  type StorageLike,
} from "../src/ui/model/leitner.ts";
import { range } from "./helpers.ts";

/** Seeds sampled for every kind. */
const SEEDS = range(1, 24);

/** The observation at the drill's moment, from a game played here with the random bots, as npm run sim plays it. */
function replayMoment(drill: Drill): Observation {
  const { players, gameSeed, year, phase, bots } = drill.source;
  expect(bots).toEqual(new Array<string>(players).fill("random"));
  const game = new Game({ players, seed: gameSeed }, bots);
  const agents: Agent[] = range(0, players - 1).map((seat) =>
    createRandomBot({ seat, players, rng: Rng.create(gameSeed, STREAM.bot + seat) }),
  );
  const wanted = phase === "trade" ? "trade" : "place";
  for (let r = game.request; r !== null; r = game.request) {
    if (r.kind === wanted && r.observation.year === year) return r.observation;
    game.submit(decide(agents[r.seat] as Agent, r));
  }
  throw new Error(`không tới được năm ${year}`);
}

/** The right answer computed here, straight from the valuation module, for the drill's task. */
function expectedOf(drill: Drill): Rational | number[] {
  const pos = drill.position;
  const task = drill.task;
  switch (task.kind) {
    case "marginal":
      return Rational.of(itemValue(pos, task.item, task.seat));
    case "surplus":
      return Rational.of(transferValue(pos, task.transfer).G);
    case "placement": {
      // Every empty lot of the seat, with the best income once the tile is on it and the rest placed at best.
      const empties = pos.owner.flatMap((o, lot) => (lot > 0 && o === task.seat && pos.shopAt[lot] === -1 ? [lot] : []));
      const incomes = empties.map((lot) => potentialIncome(applyPlacements(pos, task.seat, [{ lot, shop: task.shop }]), task.seat));
      const top = Math.max(...incomes);
      return empties.filter((_, i) => incomes[i] === top);
    }
    default: {
      const prices = dealPricesOf(pos, task.item, task.seller, task.buyer, { buyer: task.lambda, seller: task.lambda });
      if (task.kind === "floor") return prices.floor;
      if (task.kind === "ceiling") return prices.ceiling;
      if (task.kind === "fair") return prices.fair;
      return openingFor(prices, task.role);
    }
  }
}

describe("drills from real games", () => {
  const drills = DRILL_KINDS.flatMap((kind) => SEEDS.map((seed) => generateDrill(seed, kind)));

  it("take their position from the moment of a game the engine plays with the random bots", () => {
    for (const d of drills) {
      const obs = replayMoment(d);
      expect(positionOf(obs), `${d.kind} seed ${d.seed}`).toEqual(d.position);
      expect(observationAt(d.source)).toEqual(obs);
      expect(d.position.phase).toBe(d.kind === "placement" ? "place_shop_tiles" : "trade");
      expect(d.R).toBe(remainingOf(d.position));
      const board = boardOf(d.position);
      expect(board.owner).toHaveLength(d.position.owner.length - 1);
    }
    expect(new Set(drills.map((d) => d.source.players))).toEqual(new Set(range(RULES.players.min, RULES.players.max)));
    expect(new Set(drills.map((d) => d.source.year)).size).toBeGreaterThan(3);
  });

  it("answer what the valuation module says about that position", () => {
    for (const d of drills) {
      const label = `${d.kind} seed ${d.seed}`;
      const expected = expectedOf(d);
      if (d.answer.type === "lot") {
        expect(d.kind).toBe("placement");
        const task = d.task as Extract<Drill["task"], { kind: "placement" }>;
        const empties = d.position.owner.flatMap((o, lot) =>
          lot > 0 && o === task.seat && d.position.shopAt[lot] === -1 ? [lot] : [],
        );
        expect(d.answer.choices, label).toEqual(empties);
        expect(d.position.hands[task.seat]?.[SHOP_IDS.indexOf(task.shop)], label).toBeGreaterThan(0);
        expect(d.answer.lots, label).toEqual(expected);
        expect(d.answer.lots.length, `${label}: có lô sai để chọn`).toBeLessThan(d.answer.choices.length);
      } else {
        expect((expected as Rational).eq(d.answer.value), `${label}: ${d.answer.value} khác ${expected}`).toBe(true);
        const price = ["floor", "ceiling", "fair", "opening"].includes(d.kind);
        expect(d.answer.tolerance.eq(price ? Rational.fraction(1, 2) : 0), label).toBe(true);
        expect(d.answer.unit).toBe(d.kind === "marginal" ? "perYear" : "total");
      }
      if (d.task.kind === "floor" || d.task.kind === "ceiling" || d.task.kind === "fair" || d.task.kind === "opening") {
        expect(d.task.lambda.eq(Rational.fraction(1, d.position.players - 1))).toBe(true);
        expect(d.task.seller).not.toBe(d.task.buyer);
      }
    }
  });

  it("grade the exact answer right and a wrong one wrong, and end the worked solution on the answer", () => {
    for (const d of drills) {
      const label = `${d.kind} seed ${d.seed}`;
      expect(d.steps.length, label).toBeGreaterThan(1);
      if (d.answer.type === "lot") {
        for (const lot of d.answer.choices) {
          const verdict = grade(d, String(lot));
          expect(verdict.ok && verdict.correct, `${label}, lô ${lot}`).toBe(d.answer.lots.includes(lot));
        }
        expect(grade(d, "0").ok).toBe(false);
        for (const lot of d.answer.lots) expect(d.steps.at(-1)).toContain(`lô ${lot}`);
      } else {
        const v = d.answer.value;
        expect(grade(d, v.toString())).toMatchObject({ ok: true, correct: true });
        expect(grade(d, v.add(d.answer.tolerance).add(1).toString())).toMatchObject({ ok: true, correct: false });
        expect(grade(d, v.sub(d.answer.tolerance).sub(1).toString())).toMatchObject({ ok: true, correct: false });
        expect(grade(d, "không phải số").ok).toBe(false);
        // The nearest integer is right for a price, and only the exact value for an integer answer.
        expect(grade(d, String(Math.round(v.toNumber())))).toMatchObject({ ok: true, correct: true });
        expect(d.steps.at(-1), label).toContain(numberText(v));
        expect(answerText(d)).toContain(numberText(v));
      }
      for (const lot of d.focusLots) expect(d.position.owner[lot], label).not.toBeNull();
      for (const r of d.roles) expect(r.seat).toBeLessThan(d.position.players);
      expect(d.prompt.length).toBeGreaterThan(20);
    }
  });

  it("are the same for the same seed and kind, and differ across seeds", () => {
    for (const kind of DRILL_KINDS) {
      for (const seed of [0, 7, 4294967295]) {
        const a = generateDrill(seed, kind);
        const b = generateDrill(seed, kind);
        expect(b).toEqual(a);
        expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      }
      const games = new Set(SEEDS.map((seed) => generateDrill(seed, kind).source.gameSeed));
      expect(games.size, kind).toBeGreaterThan(SEEDS.length * 0.8);
    }
    expect(() => generateDrill(-1, "fair")).toThrow(RangeError);
    expect(() => generateDrill(1.5, "fair")).toThrow(RangeError);
  });

  it("are mostly about items that join or complete a shop", () => {
    // Worth more than a lone tile a year: the item joins or completes a shop of the seat.
    const lone = RULES.income.incomplete[1] as number;
    const marginal = drills.filter((d) => d.kind === "marginal");
    const rich = marginal.filter((d) => d.answer.type === "number" && d.answer.value.gt(lone));
    expect(rich.length).toBeGreaterThan(marginal.length / 2);
  });

  it("name the tile type they ask about, for its icon next to the question", () => {
    for (const d of drills) {
      const shop = drillShop(d.task);
      const label = `${d.kind} seed ${d.seed}`;
      if (d.task.kind === "placement") expect(shop, label).toBe(d.task.shop);
      else {
        const item = d.task.kind === "surplus" ? d.task.transfer : d.task.item;
        expect(shop, label).toBe(item.kind === "tile" ? item.shop : null);
      }
      if (shop !== null) expect(SHOP_IDS, label).toContain(shop);
    }
    expect(drills.some((d) => d.kind !== "placement" && drillShop(d.task) !== null)).toBe(true);
  });
});

describe("placing tiles on a position", () => {
  it("applyPlacements puts the best plan on the board at the income the plan says, and refuses illegal ones", () => {
    let checked = 0;
    for (const seed of [3, 4, 5]) {
      const pos = generateDrill(seed, "placement").position;
      for (let seat = 0; seat < pos.players; seat++) {
        const plan = seatPlan(pos, seat);
        const placed = applyPlacements(pos, seat, plan.placements);
        expect(currentIncome(placed, seat)).toBe(plan.income);
        expect(potentialIncome(placed, seat)).toBe(plan.income);
        expect(pos.shopAt.filter((t) => t >= 0)).toHaveLength(placed.shopAt.filter((t) => t >= 0).length - plan.placements.length);
        checked += plan.placements.length;
      }
      const other = pos.owner.findIndex((o, lot) => lot > 0 && o !== null && o !== 0 && pos.shopAt[lot] === -1);
      const t = (pos.hands[0] ?? []).findIndex((c) => c > 0);
      if (other > 0 && t >= 0) {
        expect(() => applyPlacements(pos, 0, [{ lot: other, shop: SHOP_IDS[t] as string }])).toThrow(RangeError);
      }
      const built = pos.owner.findIndex((o, lot) => lot > 0 && o === 0 && pos.shopAt[lot] !== -1);
      if (built > 0 && t >= 0) {
        expect(() => applyPlacements(pos, 0, [{ lot: built, shop: SHOP_IDS[t] as string }])).toThrow(RangeError);
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});

describe("answers as typed", () => {
  it("reads integers, fractions, decimals with a point or a comma, and money signs", () => {
    const cases: [string, string][] = [
      ["40", "40"],
      [" -20 ", "-20"],
      ["−30", "-30"],
      ["+15", "15"],
      ["280/3", "280/3"],
      ["93,5", "187/2"],
      ["93.25", "373/4"],
      ["$50k", "50"],
      ["1 200", "1200"],
    ];
    for (const [text, value] of cases) expect(parseAnswer(text)?.toString(), text).toBe(value);
    for (const text of ["", "abc", "1/0", "--3", "4/"]) expect(parseAnswer(text), text).toBeNull();
  });
});

// ----------------------------------------------------------------------------- Leitner progress

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** Answers `count` questions, right when `right(i, kind)`. */
function play(progress: DrillProgress, count: number, right: (i: number, kind: DrillKind) => boolean) {
  let p = progress;
  const asked = [];
  for (let i = 0; i < count; i++) {
    const q = nextQuestion(p);
    asked.push(q);
    p = recordAnswer(p, q, right(i, q.kind), 1000 + i);
  }
  return { progress: p, asked };
}

describe("Leitner boxes", () => {
  it("ask every kind once, in order, from fresh progress, with seeds from the base", () => {
    const { asked } = play(freshProgress(42), DRILL_KINDS.length, () => true);
    expect(asked.map((q) => q.kind)).toEqual(DRILL_KINDS);
    expect(asked.map((q) => q.seed)).toEqual(range(0, DRILL_KINDS.length - 1).map((i) => mixSeed(42, i)));
    expect(asked.every((q) => !q.retry)).toBe(true);
  });

  it("move a right kind one box up and a wrong one back to box 1, due again after its box's interval", () => {
    let p = freshProgress(1);
    const q = nextQuestion(p);
    p = recordAnswer(p, q, true, 500);
    expect(p.cards[q.kind]).toEqual({ box: 2, due: 1 + (BOX_INTERVALS[1] as number), retry: null });
    for (let box = 3; box <= BOX_COUNT + 1; box++) {
      p = recordAnswer(p, { ...q, seed: newQuestionSeed(p) }, true, 500);
      expect(p.cards[q.kind].box).toBe(Math.min(box, BOX_COUNT));
    }
    p = recordAnswer(p, { ...q, seed: 99 }, false, 500);
    expect(p.cards[q.kind]).toEqual({ box: 1, due: p.step + (BOX_INTERVALS[0] as number), retry: 99 });
  });

  it("ask a missed question again, with the same seed, once the kinds due before it are done", () => {
    // The first question is answered wrong, everything after it right.
    const { progress, asked } = play(freshProgress(5), 12, (i) => i !== 0);
    const first = asked[0] as (typeof asked)[number];
    const again = asked.findIndex((q, i) => i > 0 && q.kind === first.kind);
    expect(again).toBe(DRILL_KINDS.length);
    expect(asked[again]).toEqual({ kind: first.kind, seed: first.seed, retry: true });
    expect(progress.cards[first.kind].retry).toBeNull();
    // A retry is not a new question: the seed counter only counts new ones.
    expect(progress.issued).toBe(asked.filter((q) => !q.retry).length);
    expect(progress.step).toBe(12);
  });

  it("keep accuracy and time by kind and in total", () => {
    const { progress } = play(freshProgress(3), 20, (i) => i % 3 !== 0);
    const totals = totalsOf(Object.values(progress.stats));
    expect(totals.answered).toBe(20);
    expect(totals.correct).toBe(range(0, 19).filter((i) => i % 3 !== 0).length);
    expect(totals.meanMs).toBeCloseTo(range(0, 19).reduce((a, i) => a + 1000 + i, 0) / 20);
    expect(boxesOf(progress).flat().sort()).toEqual([...DRILL_KINDS].sort());
    expect(progress.recent).toHaveLength(20);
    expect(totalsOf([]).meanMs).toBeNull();
  });

  it("start new questions from another seed without losing boxes or statistics", () => {
    const { progress } = play(freshProgress(3), 9, () => true);
    const moved = withBase(progress, 77);
    expect(moved.issued).toBe(0);
    expect(moved.cards).toEqual(progress.cards);
    expect(moved.stats).toEqual(progress.stats);
    expect(newQuestionSeed(moved)).toBe(mixSeed(77, 0));
    expect(() => withBase(progress, -1)).toThrow(RangeError);
  });
});

describe("stored progress", () => {
  it("round-trips through storage", () => {
    const storage = memoryStorage();
    const { progress } = play(freshProgress(8), 15, (i) => i % 2 === 0);
    expect(saveProgress(storage, progress)).toBe(true);
    expect(storage.data.has(STORAGE_KEY)).toBe(true);
    expect(loadProgress(storage, 1)).toEqual({ progress, status: "loaded" });
  });

  it("starts fresh when nothing is stored or the stored data is not progress", () => {
    const storage = memoryStorage();
    expect(loadProgress(storage, 4)).toEqual({ progress: freshProgress(4), status: "empty" });
    for (const text of ["{", "null", "[]", '{"version":2}', JSON.stringify({ ...freshProgress(1), step: -1 })]) {
      storage.data.set(STORAGE_KEY, text);
      expect(loadProgress(storage, 4), text).toEqual({ progress: freshProgress(4), status: "invalid" });
    }
    const bad = { ...freshProgress(1), cards: { ...freshProgress(1).cards, fair: { box: 9, due: 0, retry: null } } };
    expect(parseProgress(JSON.parse(JSON.stringify(bad)))).toBeNull();
  });

  it("gives a kind added since the save a fresh card", () => {
    const saved = JSON.parse(JSON.stringify(play(freshProgress(2), 5, () => true).progress)) as Record<string, unknown>;
    const cards = saved.cards as Record<string, unknown>;
    const stats = saved.stats as Record<string, unknown>;
    delete cards.opening;
    delete stats.opening;
    const loaded = parseProgress(saved);
    expect(loaded?.cards.opening).toEqual(freshProgress(2).cards.opening);
    expect(loaded?.cards.marginal.box).toBe(2);
  });

  it("works on progress in memory when storage is missing or throws", () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(loadProgress(null, 6)).toEqual({ progress: freshProgress(6), status: "blocked" });
    expect(loadProgress(throwing, 6)).toEqual({ progress: freshProgress(6), status: "blocked" });
    const { progress } = play(freshProgress(6), 3, () => true);
    expect(saveProgress(null, progress)).toBe(false);
    expect(saveProgress(throwing, progress)).toBe(false);
    // Reading works but writing does not (a full storage): the save says so.
    const full: StorageLike = { getItem: () => null, setItem: throwing.setItem };
    expect(loadProgress(full, 6).status).toBe("empty");
    expect(saveProgress(full, progress)).toBe(false);
  });
});
