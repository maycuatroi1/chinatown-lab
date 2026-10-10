/**
 * The valuation module on game states: positions taken from real games of the engine, positions built to realise
 * the golden cases on the board, and random positions checked against a brute-force search scored by the engine's
 * own income rules.
 */
import { describe, expect, it } from "vitest";
import { decide, type Agent } from "../src/engine/agent.ts";
import { ALL_LOTS, SHOP_IDS, SHOP_TYPES, type ShopId } from "../src/engine/board.ts";
import { Game, MONEY_UNIT } from "../src/engine/game.ts";
import { Rng, STREAM } from "../src/engine/rng.ts";
import { findShops, incomeBySeat } from "../src/engine/shops.ts";
import type { DecisionRequest, LotTransfer, Offer } from "../src/engine/types.ts";
import { createRandomBot } from "../src/bots/random.ts";
import { GOLDEN_CASES } from "../src/rules/golden.ts";
import { RULES } from "../src/rules/index.ts";
import {
  Rational,
  applyTransfers,
  bestUse,
  blockOf,
  buildPosition,
  chainOf,
  coalitionW,
  completionOdds,
  currentIncome,
  dealPricesOf,
  itemValue,
  joinGain,
  lotOption,
  offerW,
  placeNowValue,
  planPlacement,
  positionOf,
  positionOfState,
  potentialIncome,
  projectedScores,
  publicMoney,
  rankWeights,
  remainingIncomes,
  remainingOf,
  seatPlan,
  tileStep,
  tilesDrawnIn,
  transferValue,
  uniformWeights,
  valueOffer,
  valueTable,
  type Item,
  type PlacementPlan,
  type Position,
} from "../src/valuation/index.ts";
import { inducedPath, range } from "./helpers.ts";

const G = GOLDEN_CASES;
const LAST_YEAR = RULES.endOfGame.afterYear;
const PLAYER_COUNTS = range(RULES.players.min, RULES.players.max);

function same(actual: Rational, expected: string, label: string): void {
  expect(actual.toString(), label).toBe(Rational.parse(expected).toString());
}

/** Plays a game with random bots, calling `check` on the game before each decision. */
function playChecking(players: number, seed: number, check: (game: Game, request: DecisionRequest) => void): Game {
  const game = new Game({ players, seed }, range(1, players).map(() => "random"));
  const agents: Agent[] = range(0, players - 1).map((seat) =>
    createRandomBot({ seat, players, rng: Rng.create(seed, STREAM.bot + seat) }),
  );
  for (let r = game.request; r !== null; r = game.request) {
    check(game, r);
    game.submit(decide(agents[r.seat] as Agent, r));
  }
  return game;
}

// ----------------------------------------------------------------------------- brute force reference

function emptiesOf(pos: Position, seat: number): number[] {
  return ALL_LOTS.filter((lot) => pos.owner[lot] === seat && pos.shopAt[lot] === -1);
}

function searchSize(pos: Position, seat: number): number {
  const types = (pos.hands[seat] ?? []).filter((n) => n > 0).length;
  return (types + 1) ** emptiesOf(pos, seat).length;
}

/** Board arrays of a position as the engine's findShops takes them. */
function boardOf(pos: Position): { owner: (number | null)[]; shop: (ShopId | null)[] } {
  return { owner: pos.owner.slice(), shop: pos.shopAt.map((t) => (t < 0 ? null : (SHOP_IDS[t] as ShopId))) };
}

/** Best yearly income of `seat` by trying every placement of its hand on its empty lots, paid by findShops. */
function bruteForceIncome(pos: Position, seat: number): number {
  const { owner, shop } = boardOf(pos);
  const empties = emptiesOf(pos, seat);
  const hand = (pos.hands[seat] ?? []).slice();
  let best = -1;
  const visit = (i: number): void => {
    if (i === empties.length) {
      best = Math.max(best, incomeBySeat(findShops(owner, shop), pos.players)[seat] as number);
      return;
    }
    visit(i + 1);
    const lot = empties[i] as number;
    for (let t = 0; t < hand.length; t++) {
      if ((hand[t] as number) <= 0) continue;
      hand[t] = (hand[t] as number) - 1;
      shop[lot] = SHOP_IDS[t] as ShopId;
      visit(i + 1);
      shop[lot] = null;
      hand[t] = (hand[t] as number) + 1;
    }
  };
  visit(0);
  return best;
}

/**
 * Checks a plan of `seat` (its best plan by default): legal placements, an income the engine's own rules pay for
 * them, and, for an exact plan, the optimum of the brute force.
 */
function checkPlan(pos: Position, seat: number, label: string, plan: PlacementPlan = seatPlan(pos, seat)): void {
  const { owner, shop } = boardOf(pos);
  const paid = () => incomeBySeat(findShops(owner, shop), pos.players)[seat];
  expect(plan.current, `${label}: thu nhập hiện tại`).toBe(paid());
  const hand = (pos.hands[seat] ?? []).slice();
  for (const p of plan.placements) {
    expect(owner[p.lot], `${label}: lô ${p.lot} của ghế`).toBe(seat);
    expect(shop[p.lot], `${label}: lô ${p.lot} trống`).toBeNull();
    const t = SHOP_IDS.indexOf(p.shop);
    hand[t] = (hand[t] as number) - 1;
    expect(hand[t], `${label}: đủ ô ${p.shop}`).toBeGreaterThanOrEqual(0);
    shop[p.lot] = p.shop;
  }
  expect(paid(), `${label}: thu nhập của phương án`).toBe(plan.income);
  if (plan.exact) expect(plan.income, `${label}: tối ưu`).toBe(bruteForceIncome(pos, seat));
}

/** A random position around one district, with several seats' tiles of a few types mixed together. */
function randomPosition(rng: Rng): Position {
  const players = rng.pick(PLAYER_COUNTS);
  const types = rng.shuffle(range(0, SHOP_TYPES.length - 1)).slice(0, 2 + rng.int(2));
  const district = rng.pick(RULES.board.districts);
  const lots = rng.shuffle(district.grid.flat().filter((v) => v !== 0));
  const used = new Array<number>(SHOP_TYPES.length).fill(0);
  const take = (t: number): boolean => {
    if ((used[t] as number) >= (SHOP_TYPES[t]?.copies as number)) return false;
    used[t] = (used[t] as number) + 1;
    return true;
  };
  const mine = 5 + rng.int(5);
  const spec = lots.slice(0, mine + 3).map((lot, i) => {
    const t = rng.pick(types);
    const built = rng.chance(0.5) && take(t);
    return { lot, owner: i < mine ? 0 : 1, shop: built ? (SHOP_IDS[t] as ShopId) : null };
  });
  const hand: Record<ShopId, number> = {};
  for (const t of types) {
    let n = rng.int(3);
    while (n > 0 && take(t)) {
      hand[SHOP_IDS[t] as ShopId] = (hand[SHOP_IDS[t] as ShopId] ?? 0) + 1;
      n--;
    }
  }
  return buildPosition({ players, year: 1 + rng.int(LAST_YEAR), lots: spec, hands: [hand] });
}

describe("best placement", () => {
  it("matches the brute force on random positions", () => {
    const rng = Rng.create(20261010, 0);
    let compared = 0;
    for (let k = 0; k < 400; k++) {
      const pos = randomPosition(rng);
      if (searchSize(pos, 0) > 50_000) continue;
      checkPlan(pos, 0, `vị trí ngẫu nhiên ${k}`);
      compared++;
    }
    expect(compared).toBeGreaterThan(300);
  });

  it("matches the brute force on every seat of real games", () => {
    let compared = 0;
    for (const players of PLAYER_COUNTS) {
      for (const seed of [1, 2]) {
        playChecking(players, seed, (game, r) => {
          if (r.kind !== "place" && !(r.kind === "trade" && r.round === 1)) return;
          const pos = positionOfState(game.state);
          for (let seat = 0; seat < players; seat++) {
            if (searchSize(pos, seat) > 3_000) continue;
            checkPlan(pos, seat, `${players} người, seed ${seed}, năm ${pos.year}, ghế ${seat}`);
            compared++;
          }
        });
      }
    }
    expect(compared).toBeGreaterThan(500);
  });

  it("falls back to a greedy plan, flagged inexact, past the search limit", () => {
    const rng = Rng.create(7, 0);
    for (let k = 0; k < 50; k++) {
      const pos = randomPosition(rng);
      const lots = ALL_LOTS.filter((lot) => pos.owner[lot] === 0);
      const plan = planPlacement({ lots, shopAt: pos.shopAt, hand: pos.hands[0] as number[] }, 1);
      if (emptiesOf(pos, 0).length > 0 && (pos.hands[0] ?? []).some((n) => n > 0)) expect(plan.exact).toBe(false);
      checkPlan(pos, 0, `vị trí ${k}, tham lam`, plan);
      expect(plan.income).toBeLessThanOrEqual(potentialIncome(pos, 0));
    }
  });
});

describe("positions of real games", () => {
  it("a bot's observation gives the same position as the god view, and offers move it as the engine does", () => {
    let offers = 0;
    playChecking(4, 5, (game, r) => {
      const fromState = positionOfState(game.state);
      expect(positionOf(r.observation)).toEqual(fromState);
      if (r.kind === "respond") {
        offers++;
        const after = applyTransfers(fromState, r.offer.transfers);
        for (const t of r.offer.transfers) {
          if (t.kind === "lot") expect(after.owner[t.lot]).toBe(t.to);
        }
      }
    });
    expect(offers).toBeGreaterThan(0);
  });

  it("money of every seat follows from the public history", () => {
    for (const players of PLAYER_COUNTS) {
      playChecking(players, 11, (game, r) => {
        const money = publicMoney(r.observation);
        expect(money).toEqual(game.state.money);
        expect(money[r.seat]).toBe(r.observation.money);
        const R = remainingOf(positionOf(r.observation));
        const pos = positionOf(r.observation);
        expect(projectedScores(r.observation)).toEqual(money.map((m, k) => m + R * currentIncome(pos, k)));
      });
    }
  });

  it("the value table holds m_k(x) of every lot and tile for every seat", () => {
    let checked = 0;
    playChecking(4, 3, (game, r) => {
      if (r.kind !== "trade" || r.round !== 1 || r.seat !== (game.state.year - 1) % 4) return;
      const pos = positionOf(r.observation);
      const table = valueTable(pos);
      expect(table.lots.map((l) => l.lot)).toEqual(ALL_LOTS.filter((lot) => pos.owner[lot] !== null));
      for (const row of table.lots) {
        for (let k = 0; k < pos.players; k++) {
          expect(row.values[k], `lô ${row.lot}, ghế ${k}`).toBe(itemValue(pos, { kind: "lot", lot: row.lot }, k));
          expect(row.values[k]).toBeGreaterThanOrEqual(0);
        }
        checked++;
      }
      for (const row of table.tiles) {
        for (let k = 0; k < pos.players; k++) {
          expect(row.values[k], `ô ${row.shop}, ghế ${k}`).toBe(itemValue(pos, { kind: "tile", shop: row.shop }, k));
        }
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(100);
  });

  it("W of two-party offers sums to (1 - λ)(A + B), three-party offers to the coalition total", () => {
    const counts = { two: 0, three: 0 };
    for (const players of PLAYER_COUNTS) {
      playChecking(players, 9, (_game, r) => {
        if (r.kind !== "respond") return;
        const pos = positionOf(r.observation);
        const valued = valueOffer(pos, r.offer);
        const parties = [...new Set(r.offer.transfers.flatMap((t) => [t.from, t.to]))];
        for (let k = 0; k < players; k++) {
          const cash = valued.cash[k] as number;
          expect(valued.deltas[k]?.eq(cash + valued.R * (valued.incomeChange[k] as number))).toBe(true);
          if (!parties.includes(k)) expect(valued.deltas[k]?.isZero()).toBe(true);
        }
        expect(Rational.sum(valued.deltas).eq(valued.surplus)).toBe(true);
        const sumW = Rational.sum(parties.map((k) => offerW(pos, r.offer, k, uniformWeights(players, k))));
        if (parties.length === 2) {
          const lambda = Rational.fraction(1, players - 1);
          expect(sumW.eq(Rational.ONE.sub(lambda).mul(valued.surplus))).toBe(true);
          counts.two++;
        } else {
          expect(sumW.eq(coalitionW(players, parties.length, valued.surplus))).toBe(true);
          counts.three++;
        }
      });
    }
    expect(counts.two).toBeGreaterThan(0);
    expect(counts.three).toBeGreaterThan(0);
  });

  it("G of a transfer is R x (gain - loss), and the best use is the seat that gains most", () => {
    let checked = 0;
    playChecking(5, 4, (_game, r) => {
      if (r.kind !== "trade" || r.round !== 1) return;
      const pos = positionOf(r.observation);
      const R = remainingOf(pos);
      for (const lot of ALL_LOTS) {
        const holder = pos.owner[lot];
        if (holder === null || holder === undefined) continue;
        const item: Item = { kind: "lot", lot };
        const use = bestUse(pos, item, holder);
        expect(use.loss).toBe(itemValue(pos, item, holder));
        for (let k = 0; k < pos.players; k++) {
          if (k !== holder) expect(use.gains[use.seat]).toBeGreaterThanOrEqual(use.gains[k] as number);
        }
        const t: LotTransfer = { kind: "lot", lot, from: holder, to: use.seat };
        const value = transferValue(pos, t);
        expect(value.G).toBe(use.G);
        expect(value.G).toBe(R * (value.gain - value.loss));
        const offer: Offer = { transfers: [t] };
        expect(valueOffer(pos, offer).surplus.eq(value.G)).toBe(true);
        checked++;
      }
    });
    expect(checked).toBeGreaterThan(50);
  });

  it("rank weights sum to 1, skip the seat and give the leader the most", () => {
    playChecking(4, 6, (_game, r) => {
      if (r.kind !== "trade") return;
      const scores = projectedScores(r.observation);
      const weights = rankWeights(scores, r.seat);
      expect(weights[r.seat]?.isZero()).toBe(true);
      expect(Rational.sum(weights).eq(1)).toBe(true);
      const others = range(0, 3).filter((k) => k !== r.seat);
      const leader = others.reduce((a, b) => ((scores[b] as number) > (scores[a] as number) ? b : a));
      for (const k of others) expect((weights[leader] as Rational).ge(weights[k] as Rational)).toBe(true);
      for (const a of others) {
        for (const b of others) {
          if (scores[a] === scores[b]) expect((weights[a] as Rational).eq(weights[b] as Rational)).toBe(true);
        }
      }
    });
  });

  it("completion odds of a real bag match the golden draw cases", () => {
    // Year and player count whose bag holds the golden K tiles (see valuation-golden.test.ts).
    const { K, m } = G.draw_probability.cases[0] as (typeof G.draw_probability.cases)[number];
    const optionCase = G.option_value.cases.find((c) => "delta" in c && Object.keys(c.p_by_year).length > 1);
    expect(optionCase).toBeDefined();
    const byYear = (optionCase as { p_by_year: Readonly<Record<string, string>> }).p_by_year;
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      playChecking(4, seed, (_game, r) => {
        if (found || r.kind !== "trade") return;
        const pos = positionOf(r.observation);
        const bag = pos.bag.reduce((a, n) => a + n, 0);
        const t = pos.bag.findIndex((n) => n === m);
        if (bag !== K || t < 0) return;
        const odds = completionOdds(pos, SHOP_IDS[t] as ShopId);
        expect([...odds.keys()]).toEqual(Object.keys(byYear).map(Number));
        for (const [s, p] of Object.entries(byYear)) same(odds.get(Number(s)) as Rational, p, `năm ${s}`);
        found = true;
      });
    }
    expect(found).toBe(true);
  });
});

// ----------------------------------------------------------------------------- golden cases on the board

/** R and shop size such that a lone tile is worth `lone` and the completing tile `complete` over R years. */
function shapeOf(lone: number, complete: number): { R: number; size: number; shop: ShopId } {
  const fits = range(1, LAST_YEAR).flatMap((R) =>
    SHOP_TYPES.filter((t) => R * joinGain([], t.size) === lone && R * tileStep(t.size, t.size) === complete).map(
      (t) => ({ R, size: t.size, shop: t.id }),
    ),
  );
  expect(fits.length, `hình dạng cho ${lone} và ${complete}`).toBeGreaterThan(0);
  return fits[0] as { R: number; size: number; shop: ShopId };
}

/** Trade-phase year with R incomes left. */
const yearWith = (R: number) => range(1, LAST_YEAR).find((y) => remainingIncomes(y, "trade") === R) as number;

/**
 * `completer` holds size - 1 tiles of `shop` in a row and `holder` owns the next lot with one such tile on it, so
 * the lot completes the completer's shop. Other seats hold nothing.
 */
function completingLot(players: number, R: number, size: number, shop: ShopId, holder: number, completer: number) {
  const path = inducedPath(size);
  const lot = path[size - 1] as number;
  const pos = buildPosition({
    players,
    year: yearWith(R),
    lots: [
      ...path.slice(0, size - 1).map((l) => ({ lot: l, owner: completer, shop })),
      { lot, owner: holder, shop },
    ],
  });
  return { pos, lot, item: { kind: "lot", lot } as Item };
}

/**
 * Like `completingLot`, but the lot is empty: `holder` and `completer` each hold one tile of `shop` in hand, so
 * the lot is worth a lone shop to the holder, completes the completer's shop, and is worth nothing to a seat
 * without tiles.
 */
function completingEmptyLot(players: number, R: number, size: number, shop: ShopId, holder: number, completer: number) {
  const path = inducedPath(size);
  const lot = path[size - 1] as number;
  const hands = range(0, players - 1).map((k) => (k === holder || k === completer ? { [shop]: 1 } : {}));
  const pos = buildPosition({
    players,
    year: yearWith(R),
    lots: [...path.slice(0, size - 1).map((l) => ({ lot: l, owner: completer, shop })), { lot, owner: holder }],
    hands,
  });
  return { pos, lot, item: { kind: "lot", lot } as Item };
}

describe("golden cases from positions", () => {
  it("the k-th tile and the joining lot, valued on the board", () => {
    for (const [key, row] of Object.entries(G.marginal.by_size)) {
      const size = Number(key);
      const shop = (SHOP_TYPES.find((t) => t.size === size) as (typeof SHOP_TYPES)[number]).id;
      row.forEach((step, i) => {
        const path = inducedPath(i + 1);
        const last = path[i] as number;
        const pos = buildPosition({
          players: RULES.players.min,
          year: 1,
          lots: [...path.slice(0, i).map((lot) => ({ lot, owner: 0, shop })), { lot: last, owner: 1 }],
          hands: [{ [shop]: 1 }],
        });
        expect(itemValue(pos, { kind: "tile", shop }, 0), `ô thứ ${i + 1} cỡ ${size}`).toBe(0);
        expect(itemValue(pos, { kind: "lot", lot: last }, 0), `lô cho ô thứ ${i + 1} cỡ ${size}`).toBe(step);
        const own = applyTransfers(pos, [{ kind: "lot", lot: last, from: 1, to: 0 }]);
        expect(itemValue(own, { kind: "tile", shop }, 0), `ô thứ ${i + 1} cỡ ${size}, lô của mình`).toBe(step);
      });
    }
    for (const c of G.rulebook_examples.cases) {
      if (!("merge" in c)) continue;
      const shop = (SHOP_TYPES.find((t) => t.size === c.s) as (typeof SHOP_TYPES)[number]).id;
      const [a, b] = c.merge as readonly [number, number];
      const path = inducedPath(a + 1 + b);
      const join = path[a] as number;
      const mine = [...path.slice(0, a), ...path.slice(a + 1)].map((lot) => ({ lot, owner: 0, shop }));
      const empty = buildPosition({
        players: 3,
        year: 1,
        lots: [...mine, { lot: join, owner: 1 }],
        hands: [{ [shop]: 1 }],
      });
      expect(itemValue(empty, { kind: "lot", lot: join }, 0), `${c.what}: lô trống`).toBe(c.gain);
      const built = buildPosition({ players: 3, year: 1, lots: [...mine, { lot: join, owner: 1, shop }] });
      expect(itemValue(built, { kind: "lot", lot: join }, 0), `${c.what}: lô có ô`).toBe(c.gain);
      expect(itemValue(built, { kind: "lot", lot: join }, 1)).toBe(joinGain([], c.s));
    }
  });

  it("price zone and role prices of a lot that completes a shop", () => {
    for (const c of G.price_zone.cases) {
      const { R, size, shop } = shapeOf(-c.B, c.A);
      const { pos, item } = completingLot(4, R, size, shop, 1, 0);
      const prices = dealPricesOf(pos, item, 1, 0, { buyer: c.lambda, seller: c.lambda });
      const label = `A=${c.A}, B=${c.B}, λ=${c.lambda}`;
      expect(prices.a.eq(c.A) && prices.l.eq(-c.B), label).toBe(true);
      same(prices.ceiling, c.p_max, `${label}: p_max`);
      same(prices.floor, c.p_min, `${label}: p_min`);
      same(prices.fair, c.p_star, `${label}: p*`);
      same(prices.ceiling.sub(prices.floor), c.width, `${label}: width`);
      // W of a real offer at every bill amount: positive for the buyer below the ceiling, the seller above the floor.
      const weights = (seat: number) => range(0, 3).map((k) => (k === 1 - seat ? c.lambda : "0"));
      for (let p = MONEY_UNIT; p <= c.A; p += MONEY_UNIT) {
        const offer: Offer = {
          transfers: [
            { kind: "lot", lot: (item as { lot: number }).lot, from: 1, to: 0 },
            { kind: "money", amount: p, from: 0, to: 1 },
          ],
        };
        expect(offerW(pos, offer, 0, weights(0)).gt(0), `${label}, giá ${p}, người mua`).toBe(prices.ceiling.gt(p));
        expect(offerW(pos, offer, 1, weights(1)).gt(0), `${label}, giá ${p}, người bán`).toBe(prices.floor.lt(p));
      }
    }
  });

  it("playbook purchases and sales, from the board", () => {
    for (const c of G.playbook.cases) {
      if (!("a" in c) || !("l" in c) || "c" in c) continue;
      const { R, size, shop } = shapeOf(c.l, c.a);
      const { pos, item } = completingLot(4, R, size, shop, 1, 0);
      const lambdaBuyer = "lambda_buyer" in c ? c.lambda_buyer : c.lambda_seller;
      const prices = dealPricesOf(pos, item, 1, 0, { buyer: lambdaBuyer, seller: c.lambda_seller });
      same(prices.floor, c.floor, `${c.what}: floor`);
      if ("ceiling" in c) {
        same(prices.ceiling, c.ceiling, `${c.what}: ceiling`);
        same(prices.fair, c.fair, `${c.what}: fair`);
        const opening = c.what.startsWith("Mua") ? prices.openingAsBuyer : prices.openingAsSeller;
        same(opening, c.opening, `${c.what}: opening`);
      }
    }
  });

  it("block terms when another seat's lot would complete a third seat's shop", () => {
    for (const c of G.playbook.cases) {
      if (!("block_ceiling" in c)) continue;
      const { R, size, shop } = shapeOf(c.l, c.c);
      expect(R * joinGain([], size), `${c.what}: phần bạn tự dùng là một ô lẻ`).toBe(c.a);
      // Seat 1 holds the lot, seat 2 would complete with it, seat 0 (you) would hold it as a lone shop.
      const { pos, item } = completingLot(4, R, size, shop, 1, 2);
      const block = blockOf(pos, item, 1, 2, 0, c.lambda);
      expect(block.a.eq(c.a) && block.c.eq(c.c) && block.l.eq(c.l)).toBe(true);
      same(block.ceiling, c.block_ceiling, `${c.what}: block_ceiling`);
      same(block.buyerMustPayAtLeast, c.buyer_must_pay_at_least, `${c.what}: buyer_must_pay_at_least`);
      same(block.lossIfIgnored, c.your_loss_if_ignored, `${c.what}: your_loss_if_ignored`);
      // Your W when the two trade without you is -λG at any price.
      const offer: Offer = {
        transfers: [
          { kind: "lot", lot: (item as { lot: number }).lot, from: 1, to: 2 },
          { kind: "money", amount: MONEY_UNIT, from: 2, to: 1 },
        ],
      };
      const weights = range(0, 3).map((k) => (k === 0 ? "0" : k === 3 ? "0" : c.lambda));
      expect(offerW(pos, offer, 0, weights).eq(block.lossIfIgnored.neg())).toBe(true);
    }
  });

  it("chain B -> A -> C on the board", () => {
    for (const c of G.chain_trade.cases) {
      const { R, size, shop } = shapeOf(c.b, c.c);
      // Seat 1 is B (holds the lot), seat 2 is C (completes with it), seat 0 is A with no tile to put on it.
      const { pos, item } = completingEmptyLot(4, R, size, shop, 1, 2);
      const chain = chainOf(pos, item, 1, 0, 2, c.lambda);
      expect(chain.b.eq(c.b) && chain.c.eq(c.c) && chain.u.eq(c.u)).toBe(true);
      same(chain.p1MinIfBKnows, c.p1_min_if_B_knows, "p1_min_if_B_knows");
      same(chain.p1MinIfBThinksU, c.p1_min_if_B_thinks_u, "p1_min_if_B_thinks_u");
      same(chain.p2Max, c.p2_max, "p2_max");
      same(chain.marginNeeded, c.margin_needed, "margin_needed");
      same(chain.holdupP2, c.holdup_p2, "holdup_p2");
      for (const [qBuy, p1] of Object.entries(c.p1_max_sequential)) same(chain.p1MaxSequential(qBuy), p1, `q=${qBuy}`);
    }
  });

  it("option of holding a lot for the tile that completes a shop, against placing a lone tile now", () => {
    const { K, m } = G.draw_probability.cases[0] as (typeof G.draw_probability.cases)[number];
    // The player count and year whose bag holds K tiles after that year's draws.
    const setting = PLAYER_COUNTS.flatMap((players) =>
      range(1, LAST_YEAR).flatMap((year) => {
        const drawn = range(1, year).reduce((a, y) => a + players * tilesDrawnIn(players, y), 0);
        return G.game_totals.total_tiles - drawn === K ? [{ players, year }] : [];
      }),
    )[0] as { players: number; year: number };
    expect(setting).toBeDefined();
    for (const c of G.option_value.cases) {
      if (!("delta" in c)) continue;
      const type = SHOP_TYPES.find((t) => tileStep(t.size, t.size) === c.delta) as (typeof SHOP_TYPES)[number];
      expect(type, c.what).toBeDefined();
      const path = inducedPath(type.size);
      const lot = path[type.size - 1] as number;
      const lots = [
        ...path.slice(0, type.size - 1).map((l) => ({ lot: l, owner: 0, shop: type.id })),
        { lot, owner: 0 },
      ];
      // The bag: K tiles, m of them of the waited-for type, the rest spread over the other types.
      const bag: Record<ShopId, number> = { [type.id]: m };
      let rest = K - m;
      for (const t of SHOP_TYPES) {
        if (t.id === type.id || rest === 0) continue;
        const n = Math.min(rest, t.copies);
        bag[t.id] = n;
        rest -= n;
      }
      const pos = buildPosition({ players: setting.players, year: setting.year, phase: "place_shop_tiles", lots, bag });
      const years = Object.keys(c.p_by_year).map(Number);
      const option = lotOption(pos, 0, lot, type.id, Math.max(...years));
      expect(option.delta).toBe(c.delta);
      for (const s of years) {
        same(option.byYear.get(s) as Rational, c.p_by_year[String(s)] as string, `${c.what}, năm ${s}`);
      }
      same(option.value, c.value, c.what);
      const other = SHOP_TYPES.find((t) => t.id !== type.id) as (typeof SHOP_TYPES)[number];
      for (const lone of G.option_value.cases.filter((x) => !("delta" in x))) {
        same(Rational.of(placeNowValue(pos, 0, lot, other.id)), lone.value, lone.what);
      }
    }
  });
});
