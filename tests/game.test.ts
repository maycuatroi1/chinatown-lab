import { describe, expect, it } from "vitest";
import { decide, runGame, type Agent } from "../src/engine/agent.ts";
import { LOT_COUNT, SHOP_IDS, SHOP_TYPES, shopIncome, shopType } from "../src/engine/board.ts";
import { Game, IllegalActionError, MONEY_UNIT, partiesOf, rankSeats } from "../src/engine/game.ts";
import type { DecisionRequest, Offer, Transfer } from "../src/engine/types.ts";
import type { Replay, ReplayEvent, ReplaySnapshot } from "../src/replay/schema.ts";
import { RULES } from "../src/rules/index.ts";
import { randomSeats, range, scripted, scriptedSeat } from "./helpers.ts";

const PLAYER_COUNTS = range(RULES.players.min, RULES.players.max);
const TOTAL_TILES = SHOP_TYPES.reduce((a, t) => a + t.copies, 0);
const LAST_YEAR = RULES.endOfGame.afterYear;
const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

type EventOf<T extends ReplayEvent["type"]> = Extract<ReplayEvent, { type: T }>;
const eventsOf = <T extends ReplayEvent["type"]>(replay: Replay, type: T): EventOf<T>[] =>
  replay.events.filter((e): e is EventOf<T> => e.type === type);

function initialSnapshot(players: number): ReplaySnapshot {
  return {
    money: new Array<number>(players).fill(RULES.startingMoney),
    owner: new Array<number | null>(LOT_COUNT).fill(null),
    shop: new Array<string | null>(LOT_COUNT).fill(null),
    hands: Array.from({ length: players }, () => []),
    deck: LOT_COUNT,
    bag: TOTAL_TILES,
  };
}

const ownedCount = (s: ReplaySnapshot) => s.owner.filter((o) => o !== null).length;
const tilesOnBoard = (s: ReplaySnapshot) => s.shop.filter((t) => t !== null).length;
const tilesInHands = (s: ReplaySnapshot) => sum(s.hands.map((h) => h.length));

/** Checks one replay against the rules, phase by phase, from its events and snapshots alone. */
function checkGame(replay: Replay): void {
  const n = replay.config.players;
  const maxRounds = replay.config.trade.max_rounds;
  let prev = initialSnapshot(n);
  let year = 0;
  let dealt: number[][] = [];
  let kept: number[][] = [];
  let tradeEvents: (EventOf<"offer"> | EventOf<"pass">)[] = [];
  let placed: EventOf<"place">[] = [];
  let income: EventOf<"income"> | null = null;
  const phasesSeen: string[] = [];

  for (const e of replay.events) {
    // Years run 1, 2, ... without skipping.
    expect(e.year === year || e.year === year + 1, JSON.stringify(e).slice(0, 80)).toBe(true);
    year = e.year;
    const row = RULES.dealTable[n]?.[e.year - 1];
    if (row === undefined) throw new Error(`năm ${e.year} ngoài Bảng 1`);
    switch (e.type) {
      case "deal": {
        dealt = e.hands;
        kept = [];
        expect(e.hands.map((h) => h.length)).toEqual(new Array<number>(n).fill(row.received));
        const all = e.hands.flat();
        expect(new Set(all).size, "không thẻ nào chia hai lần").toBe(all.length);
        // Kept cards left the game: a lot that has an owner is never dealt again.
        for (const lot of all) expect(prev.owner[lot - 1], `lô ${lot} đã có chủ mà vẫn được chia`).toBeNull();
        expect(all.length).toBeLessThanOrEqual(prev.deck);
        break;
      }
      case "keep":
        expect(e.kept).toHaveLength(row.kept);
        for (const lot of e.kept) expect(dealt[e.seat]).toContain(lot);
        kept[e.seat] = e.kept;
        break;
      case "draw":
        expect(e.tiles.map((t) => t.length)).toEqual(new Array<number>(n).fill(row.tiles));
        break;
      case "offer":
      case "pass":
        tradeEvents.push(e);
        expect(e.round).toBeLessThanOrEqual(maxRounds);
        if (e.type === "offer") {
          const parties = partiesOf({ transfers: e.transfers });
          expect(parties).toContain(e.seat);
          expect(parties.length).toBeGreaterThanOrEqual(2);
          expect(parties.length).toBeLessThanOrEqual(replay.config.trade.max_parties);
          expect(e.responses.map((r) => r.seat)).toEqual(parties.filter((p) => p !== e.seat));
          expect(e.accepted).toBe(e.responses.every((r) => r.accept));
        }
        break;
      case "place":
        placed.push(e);
        break;
      case "income":
        income = e;
        break;
      case "phase_end": {
        const s = e.state;
        phasesSeen.push(`${e.year}:${e.phase}`);
        // Conservation: tiles are in the bag, in a hand or on the board; lots never lose their owner.
        expect(s.bag + tilesInHands(s) + tilesOnBoard(s)).toBe(TOTAL_TILES);
        expect(ownedCount(s)).toBeGreaterThanOrEqual(ownedCount(prev));
        // Placed tiles never move.
        prev.shop.forEach((t, i) => {
          if (t !== null) expect(s.shop[i], `ô trên lô ${i + 1}`).toBe(t);
        });
        switch (e.phase) {
          case "deal_building_cards": {
            for (let seat = 0; seat < n; seat++) {
              for (const lot of kept[seat] ?? []) expect(s.owner[lot - 1]).toBe(seat);
            }
            expect(ownedCount(s)).toBe(ownedCount(prev) + n * row.kept);
            // Discarded cards went back: every lot is either owned or in the deck.
            expect(s.deck + ownedCount(s)).toBe(LOT_COUNT);
            break;
          }
          case "draw_shop_tiles":
            expect(s.bag).toBe(prev.bag - n * row.tiles);
            expect(s.hands.map((h) => h.length)).toEqual(prev.hands.map((h) => h.length + row.tiles));
            break;
          case "trade": {
            expect(sum(s.money)).toBe(sum(prev.money));
            expect(ownedCount(s)).toBe(ownedCount(prev));
            expect(tilesOnBoard(s)).toBe(tilesOnBoard(prev));
            const first = tradeEvents[0];
            expect(first?.seat, "ghế đi đầu xoay theo năm").toBe((e.year - 1) % n);
            expect(first?.round).toBe(1);
            // Ends after every seat passed in a row, or after the last turn of the last round.
            const tail = tradeEvents.slice(-n);
            const allPassed = tail.length === n && tail.every((t) => t.type === "pass");
            const last = tradeEvents[tradeEvents.length - 1];
            const roundsDone = last?.round === maxRounds && last.seat === (e.year - 1 + n - 1) % n;
            expect(allPassed || roundsDone).toBe(true);
            tradeEvents = [];
            break;
          }
          case "place_shop_tiles": {
            for (const p of placed) {
              for (const { lot, shop } of p.placements) {
                expect(prev.owner[lot - 1], `lô ${lot} của ghế ${p.seat}`).toBe(p.seat);
                expect(prev.shop[lot - 1], `lô ${lot} trống`).toBeNull();
                expect(s.shop[lot - 1]).toBe(shop);
              }
            }
            const count = sum(placed.map((p) => p.placements.length));
            expect(tilesOnBoard(s)).toBe(tilesOnBoard(prev) + count);
            expect(tilesInHands(s)).toBe(tilesInHands(prev) - count);
            placed = [];
            break;
          }
          case "earn_income": {
            const pay = income as EventOf<"income"> | null;
            expect(pay?.year).toBe(e.year);
            const totals = new Array<number>(n).fill(0);
            const covered = new Set<number>();
            for (const shop of pay?.shops ?? []) {
              for (const lot of shop.lots) {
                expect(covered.has(lot)).toBe(false);
                covered.add(lot);
                expect(s.owner[lot - 1]).toBe(shop.owner);
                expect(s.shop[lot - 1]).toBe(shop.shop);
              }
              const split = shopIncome(shop.lots.length, shopType(shop.shop).size);
              expect([shop.complete, shop.remainder, shop.income]).toEqual([split.complete, split.remainder, split.income]);
              totals[shop.owner] = (totals[shop.owner] ?? 0) + shop.income;
            }
            expect(covered.size).toBe(tilesOnBoard(s));
            expect(pay?.totals).toEqual(totals);
            expect(s.money).toEqual(prev.money.map((m, seat) => m + (totals[seat] ?? 0)));
            income = null;
            break;
          }
          case "advance_year":
            expect(s).toEqual(prev);
            break;
        }
        prev = s;
        break;
      }
    }
  }

  expect(phasesSeen).toEqual(range(1, LAST_YEAR).flatMap((y) => RULES.phases.map((p) => `${y}:${p}`)));
  const r = replay.result;
  expect(r.money).toEqual(prev.money);
  const { unplacedTilesValue, emptyLotsValue } = RULES.endOfGame;
  expect(r.score).toEqual(
    prev.money.map((m, seat) => {
      const emptyLots = prev.owner.filter((o, i) => o === seat && prev.shop[i] === null).length;
      return m + (prev.hands[seat]?.length ?? 0) * unplacedTilesValue + emptyLots * emptyLotsValue;
    }),
  );
  expect(r.tiles_on_board).toEqual(
    range(0, n - 1).map((seat) => prev.shop.filter((t, i) => t !== null && prev.owner[i] === seat).length),
  );
  const { rank, winners } = rankSeats(r.score, r.tiles_on_board);
  expect(r.rank).toEqual(rank);
  expect(r.winners).toEqual(winners);
  expect(Math.max(...r.score)).toBe(r.score[r.winners[0] as number]);
}

describe("a full game with random bots", () => {
  for (const players of PLAYER_COUNTS) {
    it(`${players} người: Table 1, trade protocol, placement, income and end of game`, () => {
      let redealt = false;
      for (const seed of range(1, 8)) {
        const { replay } = runGame({ players, seed }, randomSeats(players));
        checkGame(replay);
        // A discarded card goes back to the deck, so it can be dealt again in a later year.
        const seen = new Set<number>();
        for (const deal of eventsOf(replay, "deal")) {
          for (const lot of deal.hands.flat()) {
            if (seen.has(lot)) redealt = true;
            seen.add(lot);
          }
        }
      }
      expect(redealt).toBe(true);
    });
  }

  it("has a checker that notices a replay breaking the rules", () => {
    const { replay } = runGame({ players: 3, seed: 1 }, randomSeats(3));
    const copy = (): Replay => JSON.parse(JSON.stringify(replay)) as Replay;

    const moved = copy();
    const last = moved.events[moved.events.length - 1] as EventOf<"phase_end">;
    const built = last.state.shop.findIndex((t) => t !== null);
    last.state.shop[built] = null;
    expect(() => checkGame(moved)).toThrow();

    const ownedDealt = copy();
    const deals = ownedDealt.events.filter((e): e is EventOf<"deal"> => e.type === "deal");
    const firstKept = (ownedDealt.events.find((e) => e.type === "keep") as EventOf<"keep">).kept[0] as number;
    (deals[1] as EventOf<"deal">).hands[0]![0] = firstKept;
    expect(() => checkGame(ownedDealt)).toThrow();
  });

  it("returns the same result as the replay records", () => {
    const { replay, result } = runGame({ players: 4, seed: 11 }, randomSeats(4));
    expect(result.score).toEqual(replay.result.score);
    expect(eventsOf(replay, "income")).toHaveLength(LAST_YEAR);
    expect(result.money).toEqual(replay.result.money);
  });
});

describe("rankSeats", () => {
  it("ranks by score and breaks a tie by tiles on the board", () => {
    expect(rankSeats([100, 120, 120, 90], [10, 8, 9, 20])).toEqual({ rank: [3, 2, 1, 4], winners: [2] });
  });

  it("shares a place when score and tiles both tie", () => {
    expect(rankSeats([120, 120, 90], [9, 9, 20])).toEqual({ rank: [1, 1, 3], winners: [0, 1] });
  });
});

describe("trade phase", () => {
  it("ends as soon as every seat has passed in a row", () => {
    const { replay } = runGame({ players: 4, seed: 3 }, range(0, 3).map((k) => scriptedSeat(`pass-${k}`)));
    for (const year of range(1, LAST_YEAR)) {
      const turns = replay.events.filter(
        (e): e is EventOf<"pass"> | EventOf<"offer"> => (e.type === "pass" || e.type === "offer") && e.year === year,
      );
      expect(turns.map((t) => [t.type, t.seat, t.round])).toEqual(
        range(0, 3).map((i) => ["pass", (year - 1 + i) % 4, 1]),
      );
    }
  });

  it("stops after the last round when offers keep coming", () => {
    // Every seat offers one of its lots to the next seat on every turn; nobody accepts.
    const giver = (seat: number): Agent =>
      scripted({
        trade: (r) => {
          const lot = r.observation.lots.find((l) => l.owner === seat);
          return lot === undefined ? null : { transfers: [{ kind: "lot", lot: lot.lot, from: seat, to: (seat + 1) % 3 }] };
        },
      });
    const seats = range(0, 2).map((k) => ({ name: `giver-${k}`, create: () => giver(k) }));
    const { replay } = runGame({ players: 3, seed: 5, maxTradeRounds: 3 }, seats);
    for (const year of range(1, LAST_YEAR)) {
      const offers = eventsOf(replay, "offer").filter((e) => e.year === year);
      expect(offers).toHaveLength(3 * 3);
      expect(offers.every((o) => !o.accepted)).toBe(true);
    }
    expect(eventsOf(replay, "pass")).toHaveLength(0);
  });

  it("moves a lot with a shop on it: the tile stays and pays the new owner", () => {
    let built = 0;
    const seller = scripted({
      place: (r) => {
        if (r.observation.year !== 1) return [];
        const lot = r.observation.lots.find((l) => l.owner === 0 && l.shop === null);
        const shop = SHOP_IDS.find((id) => (r.observation.hands[0]?.[id] ?? 0) > 0);
        if (lot === undefined || shop === undefined) return [];
        built = lot.lot;
        return [{ lot: lot.lot, shop }];
      },
      trade: (r) =>
        r.observation.year === 2 && r.round === 1
          ? {
              transfers: [
                { kind: "lot", lot: built, from: 0, to: 1 },
                { kind: "money", amount: 2 * MONEY_UNIT, from: 1, to: 0 },
              ],
            }
          : null,
    });
    const buyer = scripted({ respond: (r) => r.proposer === 0 });
    const { replay } = runGame({ players: 3, seed: 8 }, [
      { name: "seller", create: () => seller },
      { name: "buyer", create: () => buyer },
      scriptedSeat("idle"),
    ]);
    const sale = eventsOf(replay, "offer").find((e) => e.year === 2 && e.seat === 0);
    expect(sale?.accepted).toBe(true);
    const afterTrade = replay.events.find(
      (e): e is EventOf<"phase_end"> => e.type === "phase_end" && e.year === 2 && e.phase === "trade",
    );
    expect(afterTrade?.state.owner[built - 1]).toBe(1);
    expect(afterTrade?.state.shop[built - 1]).not.toBeNull();
    const pay = eventsOf(replay, "income").find((e) => e.year === 2);
    expect(pay?.shops.find((s) => s.lots.includes(built))?.owner).toBe(1);
  });

  it("makes a three-party offer all at once, or not at all", () => {
    const ring = (accept: boolean) => {
      const proposer = scripted({
        trade: (r) => {
          if (r.observation.year !== 1 || r.round !== 1) return null;
          const lotOf = (seat: number) => r.observation.lots.find((l) => l.owner === seat)?.lot as number;
          return {
            transfers: [
              { kind: "lot", lot: lotOf(0), from: 0, to: 1 },
              { kind: "lot", lot: lotOf(1), from: 1, to: 2 },
              { kind: "lot", lot: lotOf(2), from: 2, to: 0 },
            ],
          };
        },
      });
      const seats = [
        { name: "a", create: () => proposer },
        scriptedSeat("b", { respond: () => true }),
        scriptedSeat("c", { respond: () => accept }),
        scriptedSeat("d"),
      ];
      return runGame({ players: 4, seed: 2 }, seats).replay;
    };
    for (const accept of [true, false]) {
      const replay = ring(accept);
      const offer = eventsOf(replay, "offer")[0] as EventOf<"offer">;
      expect(offer.responses).toEqual([
        { seat: 1, accept: true },
        { seat: 2, accept },
      ]);
      const before = replay.events.find((e): e is EventOf<"phase_end"> => e.type === "phase_end" && e.phase === "draw_shop_tiles");
      const after = replay.events.find((e): e is EventOf<"phase_end"> => e.type === "phase_end" && e.phase === "trade");
      for (const t of offer.transfers as EventOf<"offer">["transfers"]) {
        if (t.kind !== "lot") continue;
        expect(before?.state.owner[t.lot - 1]).toBe(t.from);
        expect(after?.state.owner[t.lot - 1]).toBe(accept ? t.to : t.from);
      }
    }
  });
});

// ----------------------------------------------------------------------------- illegal decisions

/** Answers requests with `agent` until `stop` returns true for the pending request, then returns that request. */
function advanceTo(game: Game, stop: (r: DecisionRequest) => boolean, agent: Agent = scripted()): DecisionRequest {
  for (let r = game.request; r !== null; r = game.request) {
    if (stop(r)) return r;
    game.submit(decide(agent, r));
  }
  throw new Error("ván hết trước khi tới yêu cầu cần tìm");
}

function expectIllegal(game: Game, decision: Parameters<Game["submit"]>[0], pattern: RegExp): void {
  const before = game.request;
  let caught: unknown = null;
  try {
    game.submit(decision);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(IllegalActionError);
  expect((caught as Error).message).toMatch(pattern);
  expect(game.request, "ván vẫn chờ đúng yêu cầu cũ").toBe(before);
}

const names = (n: number) => range(0, n - 1).map((k) => `seat-${k}`);

describe("illegal decisions", () => {
  it("rejects keeping the wrong number of cards or cards not dealt", () => {
    const game = new Game({ players: 4, seed: 1 }, names(4));
    const r = game.request;
    if (r?.kind !== "keep") throw new Error("yêu cầu đầu tiên phải là keep");
    expectIllegal(game, { kind: "keep", lots: r.dealt.slice(0, r.keep - 1) }, /đúng 4 thẻ/);
    const notDealt = range(1, LOT_COUNT).find((lot) => !r.dealt.includes(lot)) as number;
    expectIllegal(game, { kind: "keep", lots: [...r.dealt.slice(0, r.keep - 1), notDealt] }, /không nằm trong/);
    expectIllegal(game, { kind: "keep", lots: [...r.dealt.slice(0, r.keep - 1), r.dealt[0] as number] }, /hai lần/);
    expectIllegal(game, { kind: "trade", offer: null }, /cần quyết định loại keep/);
    game.submit({ kind: "keep", lots: r.dealt.slice(0, r.keep) });
    expect(game.request?.seat).toBe(1);
  });

  it("rejects offers that break the trade rules", () => {
    const game = new Game({ players: 4, seed: 1 }, names(4));
    const r = advanceTo(game, (x) => x.kind === "trade");
    const me = r.seat;
    const obs = r.observation;
    const mine = obs.lots.find((l) => l.owner === me)?.lot as number;
    const theirs = obs.lots.find((l) => l.owner === (me + 1) % 4)?.lot as number;
    const other = (k: number) => (me + k) % 4;
    const offer = (...transfers: Transfer[]): Parameters<Game["submit"]>[0] => ({ kind: "trade", offer: { transfers } });
    const lot = (l: number, from: number, to: number): Transfer => ({ kind: "lot", lot: l, from, to });
    const money = (amount: number, from: number, to: number): Transfer => ({ kind: "money", amount, from, to });

    expectIllegal(game, offer(), /ít nhất một món/);
    expectIllegal(game, offer(lot(theirs, me, other(1))), /không giữ lô/);
    expectIllegal(game, offer(lot(mine, other(1), other(2))), /phải là một bên/);
    expectIllegal(game, offer(lot(mine, me, me)), /trùng nhau/);
    expectIllegal(game, offer(lot(mine, me, other(1)), lot(mine, me, other(2))), /hơn một lần/);
    expectIllegal(
      game,
      offer(lot(mine, me, other(1)), money(MONEY_UNIT, other(1), other(2)), money(MONEY_UNIT, other(2), other(3))),
      /4 bên, tối đa 3/,
    );
    expectIllegal(game, offer(lot(mine, me, other(1)), money(MONEY_UNIT + 1, other(1), me)), /bội dương/);
    expectIllegal(game, offer(money(obs.money + MONEY_UNIT, me, other(1)), lot(theirs, other(1), me)), /chỉ có/);
    expectIllegal(game, offer({ kind: "tile", shop: "no_such_shop", count: 1, from: me, to: other(1) }), /không có loại/);
    const missing = SHOP_IDS.find((id) => (obs.hands[me]?.[id] ?? 0) === 0) as string;
    expectIllegal(game, offer({ kind: "tile", shop: missing, count: 1, from: me, to: other(1) }), /không đủ đưa/);

    // A legal offer that asks for more money than the other seat has: the proposer cannot know, so it is legal
    // to propose, and the other seat must reject it.
    game.submit(offer(lot(mine, me, other(1)), money(1000 * MONEY_UNIT, other(1), me)));
    const ask = game.request;
    expect(ask?.kind).toBe("respond");
    expectIllegal(game, { kind: "respond", accept: true }, /không đủ/);
    game.submit({ kind: "respond", accept: false });
  });

  it("rejects placements on lots that are not the seat's own empty lots or with tiles not in hand", () => {
    const game = new Game({ players: 3, seed: 4 }, names(3));
    const r = advanceTo(game, (x) => x.kind === "place");
    const me = r.seat;
    const obs = r.observation;
    const own = obs.lots.find((l) => l.owner === me)?.lot as number;
    const notOwn = obs.lots.find((l) => l.owner !== me)?.lot as number;
    const inHand = SHOP_IDS.find((id) => (obs.hands[me]?.[id] ?? 0) > 0) as string;
    const missing = SHOP_IDS.find((id) => (obs.hands[me]?.[id] ?? 0) === 0) as string;
    expectIllegal(game, { kind: "place", placements: [{ lot: notOwn, shop: inHand }] }, /không phải của ghế/);
    expectIllegal(game, { kind: "place", placements: [{ lot: own, shop: missing }] }, /không đủ đặt/);
    expectIllegal(
      game,
      {
        kind: "place",
        placements: [
          { lot: own, shop: inHand },
          { lot: own, shop: inHand },
        ],
      },
      /hai lần/,
    );
    expectIllegal(game, { kind: "place", placements: [{ lot: LOT_COUNT + 1, shop: inHand }] }, /không có trên bàn/);
    game.submit({ kind: "place", placements: [{ lot: own, shop: inHand }] });

    // Next year the lot holds a tile and cannot take another.
    const next = advanceTo(game, (x) => x.kind === "place" && x.seat === me);
    const tile = SHOP_IDS.find((id) => (next.observation.hands[me]?.[id] ?? 0) > 0) as string;
    expectIllegal(game, { kind: "place", placements: [{ lot: own, shop: tile }] }, /đã có ô/);
  });

  it("refuses a config outside the rules", () => {
    expect(() => new Game({ players: RULES.players.max + 1, seed: 1 }, names(RULES.players.max + 1))).toThrow(RangeError);
    expect(() => new Game({ players: 3, seed: -1 }, names(3))).toThrow(RangeError);
    expect(() => new Game({ players: 3, seed: 1 }, names(2))).toThrow(RangeError);
    expect(() => new Game({ players: 3, seed: 1, maxOfferParties: 4 }, names(3))).toThrow(RangeError);
    expect(() => new Game({ players: 3, seed: 1, maxTradeRounds: 0 }, names(3))).toThrow(RangeError);
  });
});

describe("offer helpers", () => {
  it("lists the parties of an offer", () => {
    const offer: Offer = {
      transfers: [
        { kind: "lot", lot: 1, from: 2, to: 0 },
        { kind: "money", amount: MONEY_UNIT, from: 0, to: 2 },
      ],
    };
    expect(partiesOf(offer)).toEqual([0, 2]);
  });
});
