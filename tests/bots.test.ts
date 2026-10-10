/**
 * The bots: every bot plays whole legal games; the parametric bot with the default vector is the heuristic bot,
 * decision for decision; the policy bots decide from their observation alone; and on positions built by hand the
 * policy bot prices offers, keeps cards and places tiles as research/chien-thuat-thuong-luong.md says.
 */
import { describe, expect, it } from "vitest";
import { decide, runGame, type Agent, type SeatSpec } from "../src/engine/agent.ts";
import { ALL_LOTS, SHOP_IDS, SHOP_TYPES, districtOf, neighboursOf, type ShopId } from "../src/engine/board.ts";
import { Game } from "../src/engine/game.ts";
import { observe } from "../src/engine/observation.ts";
import { Rng, STREAM } from "../src/engine/rng.ts";
import type { Decision, DecisionRequest, Observation, Offer, PublicTrade } from "../src/engine/types.ts";
import type { Phase } from "../src/rules/index.ts";
import {
  BOT_NAMES,
  DEFAULT_POLICY_PARAMS,
  DEFAULT_POLICY_VECTOR,
  POLICY_PARAM_NAMES,
  POLICY_PARAM_SPECS,
  botSeat,
  paramsFromVector,
  paramsToVector,
  parametricSeat,
  parsePolicyParams,
  policyBot,
  type PolicyParams,
} from "../src/bots/index.ts";
import { replayGame } from "../src/replay/replay.ts";
import { RULES } from "../src/rules/index.ts";
import { runSeries } from "../src/sim/simulate.ts";
import { inducedPath, range, withOtherSecrets } from "./helpers.ts";

const OBSERVATION_KEYS = ["bag", "deckSize", "hands", "incomes", "lots", "money", "phase", "players", "seat", "trades", "year"];

/** A policy bot for one seat with `params`, as the driver would create it. */
function agentFor(params: PolicyParams, seat: number, players: number): Agent {
  return policyBot(params)({ seat, players, rng: Rng.create(1, STREAM.bot + seat) });
}

/** Playbook numbers alone: no option model, uniform weights lambda = 1/(N - 1). */
const PLAYBOOK = parsePolicyParams({ optionWeight: 0, clusterWeight: 0, lambdaRank: 0 });

// ----------------------------------------------------------------------------- whole games

describe("bots in whole games", () => {
  it("are registered by name", () => {
    expect(BOT_NAMES).toEqual(expect.arrayContaining(["random", "heuristic", "parametric"]));
  });

  it("play legal games with 3, 4 and 5 players, and their replays play back", () => {
    for (const players of range(RULES.players.min, RULES.players.max)) {
      const names = range(0, players - 1).map((k) => ["heuristic", "random", "parametric"][k % 3] as string);
      const seats = names.map(botSeat);
      const summary = runSeries({
        players,
        games: 2,
        seed: 70 + players,
        seats,
        onGame: (run) => {
          expect(replayGame(run.replay).result).toEqual(run.result);
        },
      });
      expect(summary.games).toBe(2);
    }
  });

  it("the parametric bot with the default vector plays exactly as the heuristic bot", () => {
    expect(paramsFromVector(DEFAULT_POLICY_VECTOR)).toEqual(DEFAULT_POLICY_PARAMS);
    for (const seed of [3, 4]) {
      const heuristic = runGame({ players: 4, seed }, ["heuristic", "random", "heuristic", "random"].map(botSeat));
      const parametric = runGame({ players: 4, seed }, ["parametric", "random", "parametric", "random"].map(botSeat));
      expect(parametric.replay.events).toEqual(heuristic.replay.events);
      expect(parametric.result).toEqual(heuristic.result);
    }
  });

  it("a parameter vector changes how the bot plays", () => {
    const shy = parsePolicyParams({ acceptThreshold: 40, proposeThreshold: 40, holdFactor: 3 });
    let differ = 0;
    for (const seed of [3, 4, 5]) {
      const base = runGame({ players: 4, seed }, ["heuristic", "random", "random", "random"].map(botSeat));
      const seats: SeatSpec[] = [parametricSeat("parametric", shy), ...["random", "random", "random"].map(botSeat)];
      const other = runGame({ players: 4, seed }, seats);
      if (JSON.stringify(other.replay.events) !== JSON.stringify(base.replay.events)) differ++;
    }
    expect(differ).toBeGreaterThan(0);
  });

  it("the heuristic bot beats three random bots", () => {
    const summary = runSeries({
      players: 4,
      games: 30,
      seed: 3,
      seats: ["heuristic", "random", "random", "random"].map(botSeat),
    });
    expect(summary.seats[0]?.winRateCi.low).toBeGreaterThan(0.5);
  });
});

// ----------------------------------------------------------------------------- information

describe("policy bots see only their observation", () => {
  it("decide the same when only hidden information changes, and keep no state between decisions", () => {
    const players = 4;
    const seed = 9;
    const names = ["heuristic", "parametric", "random", "heuristic"];
    const game = new Game({ players, seed }, names);
    const agents = names.map((n, seat) => botSeat(n).create({ seat, players, rng: Rng.create(seed, STREAM.bot + seat) }));
    const rng = Rng.create(seed, 999);
    let checked = 0;
    for (let r: DecisionRequest | null = game.request; r !== null; r = game.request) {
      const decision = decide(agents[r.seat] as Agent, r);
      if (names[r.seat] !== "random") {
        const obs = r.observation;
        expect(Object.keys(obs).sort()).toEqual(OBSERVATION_KEYS);
        expect(obs.money).toBe(game.state.money[r.seat]);
        // The observation of a state that differs only in the other seats' money, the cards dealt to them (the
        // ones they will discard) and the deck and bag order is the same observation...
        const hidden = observe(withOtherSecrets(game.state, r.seat, rng), r.seat);
        expect(hidden).toEqual(obs);
        // ...and a fresh bot that gets it decides as the bot that has played the whole game so far.
        const fresh = agentFor(DEFAULT_POLICY_PARAMS, r.seat, players);
        expect(decide(fresh, { ...r, observation: hidden } as DecisionRequest)).toEqual(decision);
        checked++;
      }
      game.submit(decision);
    }
    expect(checked).toBeGreaterThan(40);
  });
});

// ----------------------------------------------------------------------------- positions built by hand

interface LotSpec {
  readonly lot: number;
  readonly owner: number;
  readonly shop?: ShopId;
}

/** An observation of a position written by hand; every seat has 50 plus 100 for each year already paid. */
function observation(spec: {
  readonly seat: number;
  readonly players?: number;
  readonly year: number;
  readonly phase?: Phase;
  readonly lots: readonly LotSpec[];
  readonly hands?: readonly Readonly<Record<ShopId, number>>[];
  readonly bag?: Readonly<Record<ShopId, number>>;
  readonly trades?: readonly PublicTrade[];
}): Observation {
  const players = spec.players ?? 4;
  const byLot = new Map(spec.lots.map((l) => [l.lot, l]));
  const hands = range(0, players - 1).map((k) => {
    const out: Record<ShopId, number> = {};
    for (const id of SHOP_IDS) out[id] = spec.hands?.[k]?.[id] ?? 0;
    return out;
  });
  const bag: Record<ShopId, number> = {};
  for (const t of SHOP_TYPES) {
    const used = spec.lots.filter((l) => l.shop === t.id).length + hands.reduce((a, h) => a + (h[t.id] ?? 0), 0);
    bag[t.id] = spec.bag === undefined ? t.copies - used : (spec.bag[t.id] ?? 0);
  }
  const incomes = range(1, spec.year - 1).map(() => new Array<number>(players).fill(100));
  return {
    seat: spec.seat,
    players,
    year: spec.year,
    phase: spec.phase ?? "trade",
    money: RULES.startingMoney + 100 * (spec.year - 1),
    lots: ALL_LOTS.map((lot) => ({ lot, owner: byLot.get(lot)?.owner ?? null, shop: byLot.get(lot)?.shop ?? null })),
    hands,
    bag,
    deckSize: 40,
    trades: spec.trades ?? [],
    incomes,
  };
}

function tradeRequest(obs: Observation): DecisionRequest {
  return { kind: "trade", seat: obs.seat, round: 1, maxRounds: 10, maxParties: 3, observation: obs };
}

function offerOf(agent: Agent, obs: Observation): Offer | null {
  return (decide(agent, tradeRequest(obs)) as Extract<Decision, { kind: "trade" }>).offer;
}

const typeOfSize = (size: number) => (SHOP_TYPES.find((t) => t.size === size) as { id: ShopId }).id;
const photo = SHOP_TYPES[0]?.id as ShopId;

describe("the policy bot on positions built by hand", () => {
  // "Mua lô hoàn tất Dim Sum": the bot (seat 0) has a shop of 4 tiles of a size-5 type and the fifth tile in
  // hand; seat 1 holds the lot that completes it and would put a lone tile there. Year 3, R = 4: a = 4 x 50 = 200,
  // l = 4 x 10 = 40; with lambda 1/3 the floor is 80, the fair price 120, the ceiling 160 and the opening 90.
  const five = typeOfSize(5);
  const path = inducedPath(5);
  const buyLots: LotSpec[] = [
    ...path.slice(0, 4).map((lot) => ({ lot, owner: 0, shop: five })),
    { lot: path[4] as number, owner: 1 },
  ];
  const buyHands = [{ [five]: 1 }, { [photo]: 1 }];
  const lotToMe = { kind: "lot", lot: path[4], from: 1, to: 0 };

  it("opens a purchase at the seller's floor plus a quarter of the way to the fair price", () => {
    const obs = observation({ seat: 0, year: 3, lots: buyLots, hands: buyHands });
    expect(offerOf(agentFor(PLAYBOOK, 0, 4), obs)?.transfers).toEqual([lotToMe, { kind: "money", amount: 90, from: 0, to: 1 }]);
  });

  it("concedes toward the fair price each time the same deal was turned down this year, then gives up", () => {
    const rejected = (amount: number): PublicTrade => ({
      year: 3,
      round: 1,
      proposer: 0,
      transfers: [lotToMe as Offer["transfers"][number], { kind: "money", amount, from: 0, to: 1 }],
      responses: [{ seat: 1, accept: false }],
      accepted: false,
    });
    const offers = [[rejected(90)], [rejected(90), rejected(100)], [rejected(90), rejected(100), rejected(120)]].map(
      (trades) => offerOf(agentFor(PLAYBOOK, 0, 4), observation({ seat: 0, year: 3, lots: buyLots, hands: buyHands, trades })),
    );
    // Concession 1/2 of the way per rejection: 105, rounded down to a bill, then the fair price 120.
    expect(offers[0]?.transfers[1]).toEqual({ kind: "money", amount: 100, from: 0, to: 1 });
    expect(offers[1]?.transfers[1]).toEqual({ kind: "money", amount: 120, from: 0, to: 1 });
    expect(offers[2], "sau maxAttempts lần bị từ chối").toBeNull();
    // A rejection in an earlier year does not count.
    const lastYear = { ...rejected(90), year: 2 };
    const fresh = offerOf(agentFor(PLAYBOOK, 0, 4), observation({ seat: 0, year: 3, lots: buyLots, hands: buyHands, trades: [lastYear] }));
    expect(fresh?.transfers[1]).toEqual({ kind: "money", amount: 90, from: 0, to: 1 });
  });

  it("as the seller accepts above its floor and rejects at or below it", () => {
    const seller = agentFor(PLAYBOOK, 1, 4);
    const obs = observation({ seat: 1, year: 3, lots: buyLots, hands: buyHands });
    const answer = (amount: number) =>
      decide(seller, {
        kind: "respond",
        seat: 1,
        proposer: 0,
        round: 1,
        offer: { transfers: [lotToMe as Offer["transfers"][number], { kind: "money", amount, from: 0, to: 1 }] },
        observation: obs,
      });
    expect(answer(90)).toEqual({ kind: "respond", accept: true });
    expect(answer(80)).toEqual({ kind: "respond", accept: false });
    expect(answer(70)).toEqual({ kind: "respond", accept: false });
  });

  it("opens a sale at the buyer's ceiling minus a quarter of the way to the fair price, rounded up to a bill", () => {
    // "Bán lô hoàn tất Factory": seat 1 has 5 tiles of a size-6 type and the sixth in hand; the bot holds the lot
    // that completes it. a = 4 x 60 = 240, l = 40: ceiling 190, fair 140, opening 355/2, offered at 180.
    const six = typeOfSize(6);
    const p = inducedPath(6);
    const lots: LotSpec[] = [...p.slice(0, 5).map((lot) => ({ lot, owner: 1, shop: six })), { lot: p[5] as number, owner: 0 }];
    const obs = observation({ seat: 0, year: 3, lots, hands: [{ [photo]: 1 }, { [six]: 1 }] });
    expect(offerOf(agentFor(PLAYBOOK, 0, 4), obs)?.transfers).toEqual([
      { kind: "lot", lot: p[5], from: 0, to: 1 },
      { kind: "money", amount: 180, from: 1, to: 0 },
    ]);
  });

  it("makes a chain B -> bot -> C as one three-party trade", () => {
    // Seat 1 holds the lot that completes seat 2's size-6 shop and would put a lone tile there; the bot has no use
    // for it. b = 40, c = 240, lambda 1/3: B takes at least 90, C pays at most 190; the bot opens a quarter of the
    // way in from both ends, paying 110 and asking 170, and keeps 60.
    const six = typeOfSize(6);
    const p = inducedPath(6);
    const lots: LotSpec[] = [...p.slice(0, 5).map((lot) => ({ lot, owner: 2, shop: six })), { lot: p[5] as number, owner: 1 }];
    const obs = observation({ seat: 0, year: 3, lots, hands: [{}, { [photo]: 1 }, { [six]: 1 }] });
    expect(offerOf(agentFor(PLAYBOOK, 0, 4), obs)?.transfers).toEqual([
      { kind: "lot", lot: p[5], from: 1, to: 2 },
      { kind: "money", amount: 110, from: 0, to: 1 },
      { kind: "money", amount: 170, from: 2, to: 0 },
    ]);
    const noChains = parsePolicyParams({ optionWeight: 0, clusterWeight: 0, lambdaRank: 0, chainWeight: 0 });
    expect(offerOf(agentFor(noChains, 0, 4), obs)).toBeNull();
  });

  it("keeps the building cards that make a group of adjacent lots", () => {
    const group = inducedPath(4);
    const district = districtOf(group[0] as number);
    const far: number[] = [];
    for (const lot of ALL_LOTS) {
      if (far.length === 2) break;
      if (districtOf(lot) === district || far.some((x) => neighboursOf(x).includes(lot))) continue;
      far.push(lot);
    }
    const dealt = [far[0] as number, group[2] as number, group[0] as number, far[1] as number, group[3] as number, group[1] as number];
    const obs = observation({ seat: 0, year: 1, phase: "deal_building_cards", lots: [] });
    const keep = decide(agentFor(DEFAULT_POLICY_PARAMS, 0, 4), { kind: "keep", seat: 0, dealt, keep: 4, observation: obs });
    expect(keep).toEqual({ kind: "keep", lots: [...group].sort((a, b) => a - b) });
  });

  it("holds an empty lot for the tile that completes a shop when its option is worth more than a lone tile now", () => {
    // Two tiles of a size-3 type and the lot that completes them; a tile of another type in hand. Year 4, place
    // phase: a lone tile now is worth 3 x 10 = 30. The bag has 4 tiles of the shop's type out of 6, so the bot's
    // 3 draws next year bring one for sure: the option is 30 x (1 + 1) = 60.
    const three = typeOfSize(3);
    const lone = SHOP_TYPES.find((t) => t.id !== three)?.id as ShopId;
    const p = inducedPath(3);
    const lots: LotSpec[] = [
      { lot: p[0] as number, owner: 0, shop: three },
      { lot: p[1] as number, owner: 0, shop: three },
      { lot: p[2] as number, owner: 0 },
    ];
    const spec = { seat: 0, year: 4, phase: "place_shop_tiles" as Phase, lots, hands: [{ [lone]: 1 }], bag: { [three]: 4, [lone]: 2 } };
    const place = (params: PolicyParams, lastYear: boolean, year = 4) =>
      decide(agentFor(params, 0, 4), { kind: "place", seat: 0, lastYear, observation: observation({ ...spec, year }) });
    expect(place(DEFAULT_POLICY_PARAMS, false)).toEqual({ kind: "place", placements: [] });
    const never = parsePolicyParams({ holdFactor: 0 });
    expect(place(never, false)).toEqual({ kind: "place", placements: [{ lot: p[2], shop: lone }] });
    // In the last year an empty lot is worth nothing after the game: place.
    expect(place(DEFAULT_POLICY_PARAMS, true, 6)).toEqual({ kind: "place", placements: [{ lot: p[2], shop: lone }] });
  });
});

// ----------------------------------------------------------------------------- the vector

describe("the parameter vector", () => {
  it("names every entry once, with a default inside its bounds", () => {
    expect(new Set(POLICY_PARAM_NAMES).size).toBe(POLICY_PARAM_SPECS.length);
    for (const s of POLICY_PARAM_SPECS) {
      expect(s.min, s.name).toBeLessThanOrEqual(s.default);
      expect(s.default, s.name).toBeLessThanOrEqual(s.max);
    }
    expect(paramsToVector(DEFAULT_POLICY_PARAMS)).toEqual([...DEFAULT_POLICY_VECTOR]);
    for (const name of ["lambdaRank", "openingFraction", "concessionRate", "acceptThreshold", "holdFactor", "blockAggression"]) {
      expect(POLICY_PARAM_NAMES).toContain(name);
    }
  });

  it("clamps entries to their bounds and rounds integer entries", () => {
    const wild = POLICY_PARAM_SPECS.map((s) => s.max + 100);
    expect(paramsToVector(paramsFromVector(wild))).toEqual(POLICY_PARAM_SPECS.map((s) => s.max));
    const low = paramsFromVector(POLICY_PARAM_SPECS.map((s) => s.min - 100));
    expect(paramsToVector(low)).toEqual(POLICY_PARAM_SPECS.map((s) => s.min));
    const i = POLICY_PARAM_NAMES.indexOf("maxAttempts");
    const v = [...DEFAULT_POLICY_VECTOR];
    v[i] = 2.4;
    expect(paramsFromVector(v).maxAttempts).toBe(2);
  });

  it("reads a vector or named values, and refuses a wrong length, a non-number or an unknown name", () => {
    expect(parsePolicyParams([...DEFAULT_POLICY_VECTOR])).toEqual(DEFAULT_POLICY_PARAMS);
    expect(parsePolicyParams({ openingFraction: 0.5 }).openingFraction).toBe(0.5);
    expect(parsePolicyParams({ openingFraction: 0.5 }).lambdaRank).toBe(DEFAULT_POLICY_PARAMS.lambdaRank);
    expect(() => paramsFromVector([1, 2, 3])).toThrow(RangeError);
    expect(() => paramsFromVector(DEFAULT_POLICY_VECTOR.map(() => Number.NaN))).toThrow(RangeError);
    expect(() => parsePolicyParams({ openingFractoin: 0.5 })).toThrow(/openingFractoin/);
    expect(() => parsePolicyParams("0.25")).toThrow(RangeError);
  });
});
