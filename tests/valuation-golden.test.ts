/**
 * Every case of rules/golden-cases.json, reproduced by the valuation module in exact rationals. Inputs and expected
 * values both come from the golden file; a case that leaves an input implicit gets it from its group (see the
 * comment at that case), never from a number written here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHOP_TYPES } from "../src/engine/board.ts";
import { GOLDEN_CASES, parseGoldenCases } from "../src/rules/golden.ts";
import { RULES } from "../src/rules/index.ts";
import {
  DEFAULT_VALUATION_PARAMS,
  Rational,
  atLeast,
  blockTerms,
  boardFacts,
  chainTrade,
  coalitionW,
  completionByYear,
  dealPrices,
  drawSchedule,
  gameTotals,
  hypergeometric,
  joinGain,
  openingFor,
  optionValue,
  payeeW,
  payerW,
  priceZone,
  relativeValue,
  remainingIncomes,
  shopYearIncome,
  swapTerms,
  tileStep,
  tilesDrawnIn,
  uniformWeights,
  type Role,
} from "../src/valuation/index.ts";
import { range } from "./helpers.ts";

const G = GOLDEN_CASES;
const LAST_YEAR = RULES.endOfGame.afterYear;
const PLAYER_COUNTS = range(RULES.players.min, RULES.players.max);

/** Asserts `actual` equals the golden rational text `expected` exactly. */
function same(actual: Rational, expected: string, label: string): void {
  expect(actual.toString(), label).toBe(Rational.parse(expected).toString());
}

describe("golden file", () => {
  it("is the file the tests read, parsed by the lab's checked loader", () => {
    const raw: unknown = JSON.parse(readFileSync(new URL("../rules/golden-cases.json", import.meta.url), "utf8"));
    expect(parseGoldenCases(raw)).toEqual(GOLDEN_CASES);
  });
});

describe("income", () => {
  it("I(n, s) matches every entry of income.by_size", () => {
    for (const [key, row] of Object.entries(G.income.by_size)) {
      const s = Number(key);
      expect(SHOP_TYPES.some((t) => t.size === s), `có loại cỡ ${s}`).toBe(true);
      row.forEach((income, n) => expect(shopYearIncome(n, s), `I(${n}, ${s})`).toBe(income));
    }
  });

  it("the k-th tile adds marginal.by_size[s][k - 1]", () => {
    for (const [key, row] of Object.entries(G.marginal.by_size)) {
      const s = Number(key);
      expect(row).toHaveLength(s);
      row.forEach((step, i) => expect(tileStep(i + 1, s), `ô thứ ${i + 1} cỡ ${s}`).toBe(step));
    }
  });

  it("reproduces the rulebook examples, the joining lot included", () => {
    for (const c of G.rulebook_examples.cases) {
      if ("merge" in c) expect(joinGain(c.merge, c.s), c.what).toBe(c.gain);
      else expect(shopYearIncome(c.n, c.s), c.what).toBe(c.income);
    }
  });

  it("game totals follow from Table 1 and the shop types", () => {
    const totals = gameTotals();
    expect(totals.totalTiles).toBe(G.game_totals.total_tiles);
    const asStrings = (r: Readonly<Record<number, number>>) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k), v]));
    expect(asStrings(totals.lotsKept)).toEqual(G.game_totals.lots_kept);
    expect(asStrings(totals.tilesDrawn)).toEqual(G.game_totals.tiles_drawn);
  });

  it("board facts match the golden board", () => {
    const facts = boardFacts();
    expect(facts.lotsPerDistrict).toEqual(G.board.lots_per_district);
    expect(facts.adjacentPairs).toBe(G.board.adjacent_pairs);
    expect(Object.fromEntries(Object.entries(facts.degreeCounts).map(([k, v]) => [String(k), v]))).toEqual(
      G.board.degree_counts,
    );
    expect(facts.lotsWithFourNeighbours).toEqual(G.board.lots_with_four_neighbours);
  });
});

describe("price zone", () => {
  it("p_min, p_max, p* and the width of every case", () => {
    for (const c of G.price_zone.cases) {
      const zone = priceZone(c.A, c.B, c.lambda);
      const label = `A=${c.A}, B=${c.B}, λ=${c.lambda}`;
      same(zone.pMin, c.p_min, `${label}: p_min`);
      same(zone.pMax, c.p_max, `${label}: p_max`);
      same(zone.pStar, c.p_star, `${label}: p*`);
      same(zone.width, c.width, `${label}: width`);
      // The limits are where each side's W crosses zero (Wi_pos_iff, Wj_pos_iff).
      expect(payerW(c.A, c.B, c.lambda, zone.pMax).isZero(), label).toBe(true);
      expect(payeeW(c.A, c.B, c.lambda, zone.pMin).isZero(), label).toBe(true);
      expect(payerW(c.A, c.B, c.lambda, zone.pStar).eq(payeeW(c.A, c.B, c.lambda, zone.pStar)), label).toBe(true);
    }
  });
});

describe("draw probability", () => {
  it("hypergeometric distribution, none and at least one", () => {
    for (const c of G.draw_probability.cases) {
      const label = `K=${c.K}, m=${c.m}, D=${c.D}`;
      const dist = hypergeometric(c.K, c.m, c.D);
      expect(dist.map(String), label).toEqual(c.p_exact.map((p) => Rational.parse(p).toString()));
      same(dist[0] as Rational, c.p_none, `${label}: p_none`);
      same(atLeast(c.K, c.m, c.D, 1), c.p_at_least_one, `${label}: p_at_least_one`);
      same(Rational.sum(dist), "1", `${label}: tổng`);
    }
  });
});

/** Option cases that give delta and Pr[T <= s] by year. */
const optionCases = G.option_value.cases.filter((c): c is Extract<typeof c, { delta: number }> => "delta" in c);

describe("option value", () => {
  it("delta x sum over s of Pr[T <= s], a year without entry keeping the year before", () => {
    expect(optionCases.length).toBeGreaterThan(0);
    for (const c of optionCases) same(optionValue(c.delta, c.p_by_year), c.value, c.what);
  });

  it("the probabilities by year come from the draw schedule of a real game", () => {
    // The draw cases give the bag K and the X tiles m of the example. Find the player count and year whose bag
    // holds K tiles after that year's draws, then compute Pr[T <= s] from Table 1 for the years of each case.
    const { K, m } = G.draw_probability.cases[0] as (typeof G.draw_probability.cases)[number];
    const fits = PLAYER_COUNTS.flatMap((players) =>
      range(1, LAST_YEAR).flatMap((year) => {
        const drawn = range(1, year).reduce((a, y) => a + players * tilesDrawnIn(players, y), 0);
        return G.game_totals.total_tiles - drawn === K ? [{ players, year }] : [];
      }),
    );
    expect(fits).toHaveLength(1);
    const { players, year } = fits[0] as { players: number; year: number };
    const schedule = drawSchedule(players, year);
    for (const d of G.draw_probability.cases) expect([...schedule.values()]).toContain(d.D);
    for (const c of optionCases) {
      const years = Object.keys(c.p_by_year).map(Number);
      const odds = completionByYear({ bag: K, inBag: m, need: 1, players, year, throughYear: Math.max(...years) });
      for (const s of years) same(odds.get(s) as Rational, c.p_by_year[String(s)] as string, `${c.what}, năm ${s}`);
      same(optionValue(c.delta, odds), c.value, `${c.what}: từ lịch rút`);
    }
  });

  it("placing a lone tile now is worth R x I(1, s)", () => {
    // The lone-tile case is the alternative to the option cases of its group: same lot, same decision year, which
    // is the year before the first year whose draws the options count.
    const decisionYear = Math.min(...optionCases.flatMap((c) => Object.keys(c.p_by_year).map(Number))) - 1;
    const R = remainingIncomes(decisionYear, "place_shop_tiles");
    const loneGains = new Set(SHOP_TYPES.map((t) => joinGain([], t.size)));
    expect(loneGains.size).toBe(1);
    const lone = [...loneGains][0] as number;
    const placeNow = G.option_value.cases.filter((c) => !("delta" in c));
    expect(placeNow.length).toBeGreaterThan(0);
    for (const c of placeNow) same(Rational.of(R * lone), c.value, c.what);
  });
});

describe("chain trade", () => {
  it("thresholds, hold-up price and sequential ceilings of every case", () => {
    for (const c of G.chain_trade.cases) {
      const chain = chainTrade(c.b, c.c, c.u, c.lambda);
      same(chain.p1MinIfBKnows, c.p1_min_if_B_knows, "p1_min_if_B_knows");
      same(chain.p1MinIfBThinksU, c.p1_min_if_B_thinks_u, "p1_min_if_B_thinks_u");
      same(chain.p2Max, c.p2_max, "p2_max");
      same(chain.marginNeeded, c.margin_needed, "margin_needed");
      same(chain.holdupP2, c.holdup_p2, "holdup_p2");
      for (const [qBuy, p1] of Object.entries(c.p1_max_sequential)) {
        same(chain.p1MaxSequential(qBuy), p1, `p1_max_sequential q=${qBuy}`);
      }
      // W_A + W_B + W_C = (1 - 2λ)G at any prices; every seat exactly at its limit gains nothing.
      const p1 = chain.p1MinIfBKnows;
      const p2 = chain.p2Max;
      expect(chain.wA(p1, p2).add(chain.wB(p1)).add(chain.wC(p2)).eq(chain.totalW)).toBe(true);
      expect(chain.wB(p1).isZero() && chain.wC(p2).isZero()).toBe(true);
      expect(chain.feasible).toBe(Rational.of(c.lambda).lt(Rational.fraction(1, 2)) && chain.G.gt(0));
    }
  });

  it("at p1Equal and p2Equal the three gain the same W, a third of the total", () => {
    for (const c of G.chain_trade.cases) {
      const chain = chainTrade(c.b, c.c, c.u, c.lambda);
      const share = chain.totalW.div(3);
      const p1 = chain.p1Equal;
      const p2 = chain.p2Equal;
      expect(chain.wA(p1, p2).eq(share) && chain.wB(p1).eq(share) && chain.wC(p2).eq(share)).toBe(true);
    }
  });

  it("the coalition total (N - m)/(N - 1) G is the sum of the members' W with uniform weights", () => {
    for (const c of G.chain_trade.cases) {
      const chain = chainTrade(c.b, c.c, c.u, c.lambda);
      const p1 = chain.p1MinIfBKnows;
      const p2 = chain.p2Max;
      // Members A, B, C of the chain; their delta V add up to G whatever the prices.
      const members = [p2.sub(p1), p1.sub(c.b), Rational.of(c.c).sub(p2)];
      expect(Rational.sum(members).eq(chain.G)).toBe(true);
      for (const players of PLAYER_COUNTS) {
        const deltas = range(0, players - 1).map((k) => members[k] ?? Rational.ZERO);
        const wOf = (k: number) => relativeValue(deltas, k, uniformWeights(players, k));
        const total = Rational.sum(range(0, members.length - 1).map(wOf));
        expect(total.eq(coalitionW(players, members.length, chain.G)), `${players} người`).toBe(true);
      }
    }
  });
});

describe("playbook", () => {
  const f = DEFAULT_VALUATION_PARAMS.openingFraction;
  /** The role of the opening in a case: "Mua ..." is a purchase, "Bán ..." a sale. */
  const roleOf = (what: string): Role | null =>
    what.startsWith("Mua") ? "buyer" : what.startsWith("Bán") ? "seller" : null;

  it("ceiling, floor, fair price and the opening of the role", () => {
    for (const c of G.playbook.cases) {
      if (!("a" in c) || !("l" in c) || "c" in c) continue;
      if ("ceiling" in c) {
        const prices = dealPrices({
          a: c.a,
          l: c.l,
          lambdaBuyer: c.lambda_buyer,
          lambdaSeller: c.lambda_seller,
          openingFraction: f,
        });
        same(prices.ceiling, c.ceiling, `${c.what}: ceiling`);
        same(prices.floor, c.floor, `${c.what}: floor`);
        same(prices.fair, c.fair, `${c.what}: fair`);
        const role = roleOf(c.what);
        expect(role, c.what).not.toBeNull();
        same(openingFor(prices, role as Role), c.opening, `${c.what}: opening`);
        // The ceiling and floor are p_max and p_min of the zone with A = a, B = -l.
        const zone = priceZone(c.a, -c.l, c.lambda_buyer, c.lambda_seller);
        expect(zone.pMax.eq(prices.ceiling) && zone.pMin.eq(prices.floor) && zone.pStar.eq(prices.fair)).toBe(true);
      } else {
        // Only the seller's λ is given; the floor does not depend on the buyer's.
        const prices = dealPrices({
          a: c.a,
          l: c.l,
          lambdaBuyer: c.lambda_seller,
          lambdaSeller: c.lambda_seller,
          openingFraction: f,
        });
        same(prices.floor, c.floor, `${c.what}: floor`);
      }
    }
  });

  it("a cross swap settles at the fair cash and scores (1 - λ) G / 2", () => {
    // The swap case leaves λ at the one both sides use in the other cases of the group.
    const shared = new Set<string>();
    for (const c of G.playbook.cases) {
      if ("lambda" in c) shared.add(Rational.parse(c.lambda).toString());
      if ("lambda_buyer" in c && c.lambda_buyer === c.lambda_seller) {
        shared.add(Rational.parse(c.lambda_buyer).toString());
      }
    }
    expect(shared.size).toBe(1);
    const lambda = [...shared][0] as string;
    expect(PLAYER_COUNTS.some((n) => Rational.fraction(1, n - 1).eq(Rational.parse(lambda)))).toBe(true);
    let seen = 0;
    for (const c of G.playbook.cases) {
      if (!("dV_you" in c)) continue;
      seen++;
      const swap = swapTerms(c.dV_you, c.dV_partner, lambda);
      same(swap.cashToPartner, c.cash_to_partner, `${c.what}: cash`);
      same(swap.score, c.score, `${c.what}: score`);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("block ceiling, the price that beats it and the loss of ignoring the deal", () => {
    let seen = 0;
    for (const c of G.playbook.cases) {
      if (!("block_ceiling" in c)) continue;
      seen++;
      const block = blockTerms(c.a, c.c, c.l, c.lambda);
      same(block.ceiling, c.block_ceiling, `${c.what}: block_ceiling`);
      same(block.buyerMustPayAtLeast, c.buyer_must_pay_at_least, `${c.what}: buyer_must_pay_at_least`);
      same(block.lossIfIgnored, c.your_loss_if_ignored, `${c.what}: your_loss_if_ignored`);
      expect(block.worthBlockingAt(block.ceiling)).toBe(false);
    }
    expect(seen).toBeGreaterThan(0);
  });
});
