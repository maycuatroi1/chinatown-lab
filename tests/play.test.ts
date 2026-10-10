/**
 * The play mode's model: a session with one human seat plays the game the engine and the bots would play, checks
 * the human's decisions with the engine, and records the coach's report on every offer the human proposes or
 * answers. The coach's numbers are the valuation module's, read from the human's observation only; the summary's
 * missed deal of each year is the largest-G deal of the human that no accepted offer made.
 */
import { describe, expect, it } from "vitest";
import { botSeat } from "../src/bots/index.ts";
import { decide, runGame, type Agent } from "../src/engine/agent.ts";
import { ALL_LOTS, SHOP_IDS } from "../src/engine/board.ts";
import { Game, IllegalActionError, MONEY_UNIT, lotTradable } from "../src/engine/game.ts";
import { observe } from "../src/engine/observation.ts";
import { Rng, STREAM } from "../src/engine/rng.ts";
import type { Decision, DecisionRequest, LotTransfer, Observation, Offer, TileTransfer } from "../src/engine/types.ts";
import { replayGame } from "../src/replay/replay.ts";
import { parseReplay } from "../src/replay/schema.ts";
import { serializeReplay } from "../src/replay/serialize.ts";
import { RULES } from "../src/rules/index.ts";
import {
  Rational,
  chainOf,
  coalitionW,
  dealPrices,
  dealPricesOf,
  offerW,
  opportunityScore,
  payerW,
  positionOf,
  remainingOf,
  seatPlan,
  transferValue,
  uniformWeights,
  valueOffer,
  type Item,
} from "../src/valuation/index.ts";
import {
  CoachError,
  coachLambda,
  coachOffer,
  gradeOf,
  opportunitiesOf,
  tryCoach,
  type CoachReport,
} from "../src/ui/model/coach.ts";
import { HUMAN_NAME, PlaySession, PlaySetupError, seatNamesOf, type PlaySetup } from "../src/ui/model/play.ts";
import { range, withOtherSecrets } from "./helpers.ts";

const PLAYER_COUNTS = range(RULES.players.min, RULES.players.max);
const unit = BigInt(MONEY_UNIT);

/** The bill amount nearest below x. */
function floorBill(x: Rational): number {
  return Number(x.div(MONEY_UNIT).floor() * unit);
}

/** The agent of the heuristic bot for the human's seat, with the stream runGame would give that seat. */
function heuristicFor(setup: PlaySetup): Agent {
  return botSeat("heuristic").create({
    seat: setup.human,
    players: setup.players,
    rng: Rng.create(setup.seed, STREAM.bot + setup.human),
  });
}

/** Plays a session to the end, the human deciding with `human`, calling `visit` before each human decision. */
function playSession(
  setup: PlaySetup,
  human: (r: DecisionRequest) => Decision,
  visit: (session: PlaySession, r: DecisionRequest) => void = () => {},
): PlaySession {
  const session = new PlaySession(setup);
  for (let r = session.request; r !== null; r = session.request) {
    expect(r.seat).toBe(setup.human);
    visit(session, r);
    session.submit(human(r));
  }
  return session;
}

/** A human that keeps the first cards dealt, never trades, turns every offer down and places its hand at best. */
function passive(r: DecisionRequest): Decision {
  switch (r.kind) {
    case "keep":
      return { kind: "keep", lots: r.dealt.slice(0, r.keep) };
    case "trade":
      return { kind: "trade", offer: null };
    case "respond":
      return { kind: "respond", accept: false };
    case "place":
      return { kind: "place", placements: seatPlan(positionOf(r.observation), r.seat).placements };
  }
}

function setupsOf(seeds: readonly number[]): PlaySetup[] {
  return PLAYER_COUNTS.flatMap((players) =>
    seeds.map((seed) => ({ players, seed, human: seed % players, bots: ["heuristic"] })),
  );
}

function itemOf(t: LotTransfer | TileTransfer): Item {
  return t.kind === "lot" ? { kind: "lot", lot: t.lot } : { kind: "tile", shop: t.shop };
}

/** Checks a report against the valuation module, computed here from the same observation. */
function checkReport(obs: Observation, offer: Offer, report: CoachReport): void {
  const pos = positionOf(obs);
  const seat = obs.seat;
  const lambda = Rational.fraction(1, obs.players - 1);
  const valued = valueOffer(pos, offer);
  expect(report.R).toBe(remainingOf(pos));
  expect(report.lambda.eq(lambda)).toBe(true);
  expect(report.w.eq(offerW(pos, offer, seat, uniformWeights(obs.players, seat))), "W của người chơi").toBe(true);
  expect(report.G.eq(valued.surplus), "G").toBe(true);
  const goods = offer.transfers.filter((t): t is LotTransfer | TileTransfer => t.kind !== "money");
  expect(report.items.map((i) => i.transfer)).toEqual(goods);
  report.items.forEach((item, i) => {
    const v = transferValue(pos, goods[i] as LotTransfer | TileTransfer);
    expect([item.loss, item.gain, item.G]).toEqual([v.loss, v.gain, v.G]);
  });
  for (const party of report.values) {
    expect(party.delta.eq(valued.deltas[party.seat] as Rational)).toBe(true);
    expect(party.w.eq(offerW(pos, offer, party.seat, uniformWeights(obs.players, party.seat)))).toBe(true);
  }
  const parties = report.parties.length;
  expect(report.wFair.eq(coalitionW(obs.players, parties, valued.surplus).div(parties)), "W ở giá chia đều").toBe(true);
  expect(report.grade).toBe(gradeOf(report.w, report.wFair));
  const terms = report.terms;
  if (terms.kind === "pair") {
    const nonCash = (k: number) => (valued.deltas[k] as Rational).sub(valued.cash[k] as number);
    const A = nonCash(seat);
    const B = nonCash(terms.partner);
    // W of the human at the money it pays (Lean `Wi`), and at the fair price: (1 - λ)G / 2.
    const paid = terms.role === "buyer" ? terms.price : -terms.price;
    expect(report.w.eq(payerW(A, B, lambda, paid))).toBe(true);
    expect(report.wFair.eq(opportunityScore(valued.surplus, lambda))).toBe(true);
    const expected = dealPrices({
      a: nonCash(terms.buyer),
      l: nonCash(terms.seller).neg(),
      lambdaBuyer: lambda,
      lambdaSeller: lambda,
      openingFraction: "1/4",
    });
    for (const key of ["a", "l", "ceiling", "floor", "fair", "openingAsBuyer", "openingAsSeller"] as const) {
      expect(terms.prices[key].eq(expected[key]), key).toBe(true);
    }
    if (goods.length === 1) {
      const g = goods[0] as LotTransfer | TileTransfer;
      // One item: the seller is its giver, and the prices are those of dealPricesOf for that sale.
      expect([terms.seller, terms.buyer]).toEqual([g.from, g.to]);
      const single = dealPricesOf(pos, itemOf(g), g.from, g.to, { buyer: lambda, seller: lambda });
      for (const key of ["a", "l", "ceiling", "floor", "fair"] as const) {
        expect(terms.prices[key].eq(single[key]), `${key} của một món`).toBe(true);
      }
    }
  } else if (terms.kind === "chain") {
    const chain = chainOf(pos, terms.item, terms.holder, terms.middle, terms.last, lambda);
    const w =
      seat === terms.middle ? chain.wA(terms.p1, terms.p2) : seat === terms.holder ? chain.wB(terms.p1) : chain.wC(terms.p2);
    expect(report.w.eq(w), "W theo công thức chuỗi").toBe(true);
    expect(report.wFair.eq(chain.totalW.div(3))).toBe(true);
    expect(terms.chain.p1MinIfBKnows.eq(chain.p1MinIfBKnows) && terms.chain.p2Max.eq(chain.p2Max)).toBe(true);
  } else {
    expect(parties).toBe(3);
  }
}

/** One-item sales between the human and another seat at the fair price rounded down to a bill. */
function salesOf(obs: Observation, limit: number): Offer[] {
  return opportunitiesOf(obs)
    .slice(0, limit)
    .map((o) => {
      const price = floorBill(o.prices.fair);
      const t = o.transfer;
      return {
        transfers: price > 0 ? [t, { kind: "money", amount: price, from: t.to, to: t.from } as const] : [t],
      };
    });
}

/** A chain through the human: another seat's tradable lot goes to a third seat, money passes through the human. */
function chainThrough(obs: Observation): Offer | null {
  if (obs.players < 3) return null;
  const seat = obs.seat;
  for (const view of obs.lots) {
    if (view.owner === null || view.owner === seat || !lotTradable(view.shop !== null)) continue;
    const last = range(0, obs.players - 1).find((k) => k !== seat && k !== view.owner) as number;
    return {
      transfers: [
        { kind: "lot", lot: view.lot, from: view.owner, to: last },
        { kind: "money", amount: MONEY_UNIT, from: seat, to: view.owner },
        { kind: "money", amount: 2 * MONEY_UNIT, from: last, to: seat },
      ],
    };
  }
  return null;
}

describe("play session", () => {
  it("a human deciding as the heuristic bot plays the game runGame plays, and the replay plays back", () => {
    for (const setup of setupsOf([1, 2])) {
      const agent = heuristicFor(setup);
      const session = playSession(setup, (r) => decide(agent, r));
      const names = seatNamesOf(setup);
      expect(names[setup.human]).toBe(HUMAN_NAME);
      const run = runGame(
        { players: setup.players, seed: setup.seed },
        names.map((name) => botSeat(name === HUMAN_NAME ? "heuristic" : name)),
      );
      const replay = session.replay();
      expect(replay.seats.map((s) => s.bot)).toEqual(names);
      expect(JSON.stringify(replay.events), `${setup.players} người, seed ${setup.seed}`).toBe(JSON.stringify(run.replay.events));
      expect(replay.result).toEqual(run.replay.result);
      const check = replayGame(JSON.parse(serializeReplay(replay)), "ván chơi");
      expect([...check.result.score]).toEqual(replay.result.score);
      expect(session.finished).toBe(true);
      expect(session.request).toBeNull();
    }
  });

  it("the same setup and the same decisions give the same replay, byte for byte", () => {
    const setup: PlaySetup = { players: 4, seed: 77, human: 2, bots: ["heuristic", "random", "parametric"] };
    const texts = [0, 1].map(() => {
      const agent = heuristicFor(setup);
      return serializeReplay(playSession(setup, (r) => decide(agent, r)).replay());
    });
    expect(texts[0]).toBe(texts[1]);
    expect(parseReplay(JSON.parse(texts[0] as string)).seats.map((s) => s.bot)).toEqual(["heuristic", "random", HUMAN_NAME, "parametric"]);
  });

  it("checks the setup: player count, seed, seat and bot names", () => {
    const base: PlaySetup = { players: 4, seed: 1, human: 0, bots: [] };
    expect(seatNamesOf(base)).toEqual([HUMAN_NAME, "heuristic", "heuristic", "heuristic"]);
    expect(seatNamesOf({ ...base, human: 3, bots: ["random"] })).toEqual(["random", "random", "random", HUMAN_NAME]);
    expect(seatNamesOf({ ...base, human: 1, bots: ["random", "heuristic", "parametric"] })).toEqual([
      "random",
      HUMAN_NAME,
      "heuristic",
      "parametric",
    ]);
    const bad: PlaySetup[] = [
      { ...base, players: RULES.players.max + 1 },
      { ...base, seed: -1 },
      { ...base, seed: 2 ** 32 },
      { ...base, human: 4 },
      { ...base, bots: ["random", "random"] },
      { ...base, bots: ["nobody"] },
    ];
    for (const setup of bad) expect(() => new PlaySession(setup), JSON.stringify(setup)).toThrow(PlaySetupError);
  });

  it("an illegal decision throws IllegalActionError and the game waits on the same request", () => {
    const setup: PlaySetup = { players: 4, seed: 5, human: 1, bots: ["heuristic"] };
    const session = new PlaySession(setup);
    const keep = session.request;
    if (keep?.kind !== "keep") throw new Error("yêu cầu đầu tiên phải là giữ thẻ");
    expect(() => session.submit({ kind: "keep", lots: keep.dealt.slice(0, keep.keep + 1) })).toThrow(IllegalActionError);
    expect(session.request).toBe(keep);
    session.submit({ kind: "keep", lots: keep.dealt.slice(0, keep.keep) });
    let r = session.request;
    while (r !== null && r.kind !== "trade") {
      session.submit(r.kind === "respond" ? { kind: "respond", accept: false } : decide(heuristicFor(setup), r));
      r = session.request;
    }
    if (r === null) throw new Error("không tới lượt giao dịch");
    const before = session.offers.length;
    const other = r.observation.lots.find((l) => l.owner !== null && l.owner !== setup.human);
    if (other === undefined) throw new Error("không có lô của người khác");
    // Giving a lot the human does not hold, and paying more money than it has.
    const bad: Offer[] = [
      { transfers: [{ kind: "lot", lot: other.lot, from: setup.human, to: other.owner as number }] },
      {
        transfers: [
          { kind: "lot", lot: other.lot, from: other.owner as number, to: setup.human },
          { kind: "money", amount: r.observation.money + MONEY_UNIT, from: setup.human, to: other.owner as number },
        ],
      },
    ];
    for (const offer of bad) {
      expect(() => session.submit({ kind: "trade", offer })).toThrow(IllegalActionError);
      expect(session.request).toBe(r);
      expect(session.offers.length).toBe(before);
    }
    // The coach still prices the second one (the human may compose it) and says it cannot pay.
    const priced = tryCoach(r.observation, bad[1] as Offer);
    expect(priced.ok && !priced.report.canPay).toBe(true);
    expect(tryCoach(r.observation, bad[0] as Offer).ok).toBe(false);
  });
});

describe("coach", () => {
  it("every number on every offer is the valuation module's, on the human's observation", () => {
    const counts = { recorded: 0, pair: 0, chain: 0, other: 0, sales: 0 };
    for (const setup of setupsOf([3, 4, 5, 6, 7])) {
      const agent = heuristicFor(setup);
      const session = playSession(
        setup,
        (r) => decide(agent, r),
        (_session, r) => {
          if (r.kind !== "trade" || r.round !== 1) return;
          const obs = r.observation;
          const offers = salesOf(obs, 4);
          const chain = chainThrough(obs);
          if (chain !== null) {
            offers.push(chain);
            // The same with money between the holder and the last buyer: three parties, not a chain.
            const [lot, , paid] = chain.transfers as [LotTransfer, Offer["transfers"][number], Offer["transfers"][number]];
            offers.push({ transfers: [lot, paid, { kind: "money", amount: MONEY_UNIT, from: lot.to, to: lot.from }] });
          }
          for (const offer of offers) {
            const report = coachOffer(obs, offer);
            checkReport(obs, offer, report);
            counts[report.terms.kind]++;
            if (offer.transfers.length <= 2) counts.sales++;
          }
        },
      );
      for (const c of session.offers) {
        // The engine's offers are what the human saw in its request; the session priced them from that observation.
        counts.recorded++;
        counts[c.report.terms.kind]++;
        expect(c.report.seat).toBe(setup.human);
        expect(c.report.year).toBe(c.year);
      }
    }
    expect(counts.sales).toBeGreaterThan(10);
    expect(counts.chain).toBeGreaterThan(10);
    expect(counts.other).toBeGreaterThan(10);
    expect(counts.recorded).toBeGreaterThan(5);
  });

  it("the session's reports equal reports from observations whose hidden part was changed", () => {
    for (const setup of setupsOf([6])) {
      // The same game twice: a session, and a bare engine where the human's observation is rebuilt from a state
      // that differs in the money of the others, their dealt cards and the order of the deck and bag.
      const sessionAgent = heuristicFor(setup);
      const session = playSession(setup, (r) => decide(sessionAgent, r));
      const names = seatNamesOf(setup);
      const game = new Game({ players: setup.players, seed: setup.seed }, names);
      const agents = names.map((name, seat) =>
        botSeat(name === HUMAN_NAME ? "heuristic" : name).create({
          seat,
          players: setup.players,
          rng: Rng.create(setup.seed, STREAM.bot + seat),
        }),
      );
      const rng = Rng.create(setup.seed, 4242);
      const reports: CoachReport[] = [];
      for (let r = game.request; r !== null; r = game.request) {
        const decision = decide(agents[r.seat] as Agent, r);
        if (r.seat === setup.human) {
          const offer = r.kind === "respond" ? r.offer : r.kind === "trade" && decision.kind === "trade" ? decision.offer : null;
          if (offer !== null) {
            const hidden = observe(withOtherSecrets(game.state, setup.human, rng), setup.human);
            expect(hidden.money).toBe(r.observation.money);
            reports.push(coachOffer(hidden, offer));
          }
        }
        game.submit(decision);
      }
      expect(session.offers.map((c) => c.report)).toEqual(reports);
    }
  });

  it("grades W against the W of the fair split", () => {
    const q = (x: string) => Rational.parse(x);
    expect(gradeOf(q("-1"), q("10"))).toBe("bad");
    expect(gradeOf(q("0"), q("10"))).toBe("bad");
    expect(gradeOf(q("0"), q("-5"))).toBe("bad");
    expect(gradeOf(q("1/3"), q("10"))).toBe("fair");
    expect(gradeOf(q("10"), q("10"))).toBe("good");
    expect(gradeOf(q("40/3"), q("10"))).toBe("good");
    expect(gradeOf(q("5"), q("-5"))).toBe("good");
    expect(coachLambda(4).eq(q("1/3"))).toBe(true);
  });

  it("refuses an offer the human is not a party of, or one whose giver does not hold the item", () => {
    const session = new PlaySession({ players: 3, seed: 9, human: 0, bots: ["random"] });
    const obs = (session.request as DecisionRequest).observation;
    expect(() => coachOffer(obs, { transfers: [] })).toThrow(CoachError);
    expect(() => coachOffer(obs, { transfers: [{ kind: "money", amount: 10, from: 1, to: 2 }] })).toThrow(CoachError);
    const shop = SHOP_IDS[0] as string;
    expect(() => coachOffer(obs, { transfers: [{ kind: "tile", shop, count: 99, from: 0, to: 1 }] })).toThrow(CoachError);
    expect(() => coachOffer(obs, { transfers: [{ kind: "lot", lot: ALL_LOTS[0] as number, from: 0, to: 1 }] })).toThrow(
      CoachError,
    );
  });
});

describe("summary", () => {
  it("the missed deal of a year is the largest-G deal of the human that no accepted offer of the year made", () => {
    let missed = 0;
    for (const [i, setup] of setupsOf([1, 8, 9]).entries()) {
      const agent = heuristicFor(setup);
      // A passive human leaves deals on the table; one that plays as the heuristic bot takes some of them.
      const session = playSession(setup, i % 2 === 0 ? passive : (r) => decide(agent, r));
      const summary = session.summary();
      expect(summary.years.length).toBe(RULES.endOfGame.afterYear);
      const trades = summary.replay.events.filter((e) => e.type === "offer");
      for (const y of summary.years) {
        const start = session.startOfTrade(y.year) as Observation;
        expect(start.seat).toBe(setup.human);
        expect(start.trades.filter((t) => t.year === y.year)).toEqual([]);
        // Every one-item deal between the human and another seat, valued here with transferValue.
        const pos = positionOf(start);
        const moves: (LotTransfer | TileTransfer)[] = [];
        for (const lot of start.lots) {
          if (lot.owner === null || !lotTradable(lot.shop !== null)) continue;
          for (let k = 0; k < setup.players; k++) {
            if (k === lot.owner) continue;
            if (lot.owner === setup.human || k === setup.human) moves.push({ kind: "lot", lot: lot.lot, from: lot.owner, to: k });
          }
        }
        for (const shop of SHOP_IDS) {
          for (let from = 0; from < setup.players; from++) {
            if ((start.hands[from]?.[shop] ?? 0) === 0) continue;
            for (let to = 0; to < setup.players; to++) {
              if (to !== from && (from === setup.human || to === setup.human)) moves.push({ kind: "tile", shop, count: 1, from, to });
            }
          }
        }
        // Offers of the year that move the item of `t` from the same giver to the same receiver.
        const carrying = (t: LotTransfer | TileTransfer, accepted: boolean) =>
          trades.some(
            (e) =>
              e.type === "offer" &&
              e.year === y.year &&
              e.accepted === accepted &&
              e.transfers.some(
                (x) =>
                  x.from === t.from &&
                  x.to === t.to &&
                  (t.kind === "lot" ? x.kind === "lot" && x.lot === t.lot : x.kind === "tile" && x.shop === t.shop),
              ),
          );
        const done = (t: LotTransfer | TileTransfer) => carrying(t, true);
        const positive = moves.map((t) => ({ t, G: transferValue(pos, t).G })).filter((m) => m.G > 0);
        expect(y.found).toBe(positive.length);
        const open = positive.filter((m) => !done(m.t));
        const best = open.reduce((m, x) => Math.max(m, x.G), 0);
        if (open.length === 0) {
          expect(y.missed).toBeNull();
          continue;
        }
        missed++;
        expect(y.missed?.G).toBe(best);
        const o = y.missed as NonNullable<typeof y.missed>;
        expect(done(o.transfer)).toBe(false);
        const lambda = Rational.fraction(1, setup.players - 1);
        const prices = dealPricesOf(pos, itemOf(o.transfer), o.transfer.from, o.transfer.to, { buyer: lambda, seller: lambda });
        expect(o.prices.fair.eq(prices.fair) && o.prices.floor.eq(prices.floor) && o.prices.ceiling.eq(prices.ceiling)).toBe(true);
        expect(o.wFair.eq(opportunityScore(o.G, lambda))).toBe(true);
        expect(o.role).toBe(o.transfer.to === setup.human ? "buyer" : "seller");
        expect(y.tried).toBe(carrying(o.transfer, false));
      }
    }
    expect(missed).toBeGreaterThan(3);
  });

  it("lists every coached offer with its outcome, and sums W and the fair W over the deals", () => {
    let deals = 0;
    for (const setup of setupsOf([2, 3])) {
      const agent = heuristicFor(setup);
      const session = playSession(setup, (r) => decide(agent, r));
      const summary = session.summary();
      const offers = summary.replay.events.filter((e) => e.type === "offer");
      expect(summary.offers.length).toBe(session.offers.length);
      for (const d of summary.offers) {
        const e = offers[d.index];
        expect(e?.type === "offer" && e.year === d.year && e.round === d.round && e.seat === d.proposer).toBe(true);
        expect(d.accepted).toBe(e?.type === "offer" && e.accepted);
        expect(e?.type === "offer" && JSON.stringify(e.transfers)).toBe(JSON.stringify(d.report.offer.transfers));
        expect(d.gap.eq(d.report.w.sub(d.report.wFair))).toBe(true);
      }
      expect(summary.deals).toEqual(summary.offers.filter((d) => d.accepted));
      expect(summary.totals.w.eq(Rational.sum(summary.deals.map((d) => d.report.w)))).toBe(true);
      expect(summary.totals.wFair.eq(Rational.sum(summary.deals.map((d) => d.report.wFair)))).toBe(true);
      deals += summary.deals.length;
    }
    expect(deals).toBeGreaterThan(3);
  });
});
