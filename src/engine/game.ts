/**
 * The rules engine: one game of Chinatown from a seed, as a state machine that asks the seats for decisions.
 *
 * A year runs the phases of `RULES.phases` in order:
 *   deal_building_cards  each seat gets `received` building cards (Table 1), keeps `kept` of them and puts an
 *                        ownership marker on those lots; the kept cards leave the game, the others go back to the
 *                        deck and the deck is reshuffled.
 *   draw_shop_tiles      each seat draws `tiles` shop tiles from the bag, face up.
 *   trade                rounds of turns. On its turn a seat proposes one all-or-nothing offer (lots, tiles in hand,
 *                        money) between two or three seats, or passes; the other parties accept or reject, and the
 *                        offer happens only when all accept. The phase ends when every seat has passed in a row, or
 *                        after `maxTradeRounds` rounds. The first seat of year y is (y - 1) mod players. This turn
 *                        order is the engine's deterministic stand-in for the free, simultaneous trading at a real
 *                        table.
 *   place_shop_tiles     each seat places tiles from its hand on its own empty lots. Placed tiles never move; the
 *                        lot under one can still be traded.
 *   earn_income          every shop pays by Table 2; an oversize shop splits into complete shops and a remainder.
 *   advance_year         nothing to do.
 * After year `RULES.endOfGame.afterYear` the game ends: unplaced tiles and empty lots are worth their spec value
 * (0), the most money wins, and a tie goes to the seat with more shop tiles on the board.
 *
 * Decisions that happen at the same time at a real table (keep, place, the answers to one offer) are asked one
 * seat after another, but each seat's observation is built before any of them is applied, so no seat sees another
 * seat's choice. Every random draw comes from an `Rng` stream of the game seed. Browser-safe: no Node API.
 */
import { RULES, type DealRow, type Tradable } from "../rules/index.ts";
import type { Replay, ReplayEvent, ReplaySnapshot } from "../replay/schema.ts";
import { REPLAY_FORMAT, REPLAY_VERSION } from "../replay/schema.ts";
import { ALL_LOTS, LOT_COUNT, SHOP_IDS, SHOP_TYPES, isLot, shopIndex, type ShopId } from "./board.ts";
import { RULES_FINGERPRINT } from "./fingerprint.ts";
import { observe, publicView, type GameState, type PublicView } from "./observation.ts";
import { Rng, STREAM, isSeed } from "./rng.ts";
import { findShops, incomeBySeat } from "./shops.ts";
import type {
  Decision,
  DecisionRequest,
  GameResult,
  KeepRequest,
  LotTransfer,
  MoneyTransfer,
  Offer,
  Placement,
  PlaceRequest,
  PublicTrade,
  RespondRequest,
  TileTransfer,
  TradeRequest,
  Transfer,
} from "./types.ts";

/** Default cap on trade rounds per year. A protocol parameter of the engine, not a rule. */
export const DEFAULT_MAX_TRADE_ROUNDS = 10;
/** Most parties an offer may have when the spec allows multi-party trades. */
export const DEFAULT_MAX_OFFER_PARTIES = 3;

/** Smallest bill; every amount of money in an offer is a multiple of it. */
export const MONEY_UNIT = Math.min(...RULES.moneyDenominations);

export interface GameConfig {
  readonly players: number;
  /** Unsigned 32-bit integer. */
  readonly seed: number;
  readonly maxTradeRounds?: number;
  readonly maxOfferParties?: number;
}

export interface ResolvedGameConfig {
  readonly players: number;
  readonly seed: number;
  readonly maxTradeRounds: number;
  readonly maxOfferParties: number;
}

/** A decision that breaks the rules. The game stays at the same request, so the seat can decide again. */
export class IllegalActionError extends Error {
  readonly seat: number;
  readonly request: DecisionRequest["kind"];
  readonly reasons: readonly string[];

  constructor(seat: number, request: DecisionRequest["kind"], reasons: readonly string[]) {
    super(`ghế ${seat}, quyết định ${request} không hợp lệ: ${reasons.join("; ")}`);
    this.name = "IllegalActionError";
    this.seat = seat;
    this.request = request;
    this.reasons = reasons;
  }
}

export function resolveConfig(config: GameConfig): ResolvedGameConfig {
  const { players, seed } = config;
  if (!Number.isInteger(players) || players < RULES.players.min || players > RULES.players.max) {
    throw new RangeError(`số người phải từ ${RULES.players.min} tới ${RULES.players.max}, nhận ${players}`);
  }
  if (!isSeed(seed)) throw new RangeError(`seed phải là số nguyên từ 0 tới 4294967295, nhận ${seed}`);
  const maxTradeRounds = config.maxTradeRounds ?? DEFAULT_MAX_TRADE_ROUNDS;
  if (!Number.isInteger(maxTradeRounds) || maxTradeRounds < 1) {
    throw new RangeError(`số vòng giao dịch tối đa phải là số nguyên dương, nhận ${maxTradeRounds}`);
  }
  const maxOfferParties = config.maxOfferParties ?? (RULES.tradeRules.multiParty ? DEFAULT_MAX_OFFER_PARTIES : 2);
  if (!Number.isInteger(maxOfferParties) || maxOfferParties < 2 || maxOfferParties > players) {
    throw new RangeError(`số bên tối đa của một offer phải từ 2 tới ${players}, nhận ${maxOfferParties}`);
  }
  if (!RULES.tradeRules.multiParty && maxOfferParties > 2) {
    throw new RangeError("spec không cho giao dịch nhiều bên; số bên tối đa phải là 2");
  }
  return { players, seed, maxTradeRounds, maxOfferParties };
}

function dealRow(players: number, year: number): DealRow {
  const row = RULES.dealTable[players]?.[year - 1];
  if (row === undefined) throw new Error(`Bảng 1 không có dòng cho ${players} người, năm ${year}`);
  return row;
}

const isTradable = (kind: Tradable) => RULES.tradeRules.tradable.includes(kind);

/** Whether the rules let a lot change owner in a trade: an empty lot, or one with a shop tile when `built`. */
export function lotTradable(built: boolean): boolean {
  return built
    ? isTradable("building_lot_with_shop") && RULES.businessRules.ownershipOfBuiltShopCanBeTraded
    : isTradable("building_lot_empty");
}

function isSeat(value: unknown, players: number): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) < players;
}

/** Seats named in an offer, ascending. */
export function partiesOf(offer: Offer): number[] {
  const set = new Set<number>();
  for (const t of offer.transfers) {
    set.add(t.from);
    set.add(t.to);
  }
  return [...set].sort((a, b) => a - b);
}

/** Money `seat` pays in `offer`, gross. */
export function moneyPaidBy(offer: Offer, seat: number): number {
  let total = 0;
  for (const t of offer.transfers) if (t.kind === "money" && t.from === seat) total += t.amount;
  return total;
}

/** Copies a transfer into a fresh frozen object with the replay key order, or returns the reasons it is malformed. */
function cleanTransfer(raw: unknown, players: number, index: number, reasons: string[]): Transfer | null {
  const where = `món ${index + 1}`;
  if (raw === null || typeof raw !== "object") {
    reasons.push(`${where}: không phải object`);
    return null;
  }
  const t = raw as Record<string, unknown>;
  const { from, to } = t;
  if (!isSeat(from, players) || !isSeat(to, players)) {
    reasons.push(`${where}: from và to phải là ghế từ 0 tới ${players - 1}`);
    return null;
  }
  if (from === to) {
    reasons.push(`${where}: from và to trùng nhau (ghế ${from})`);
    return null;
  }
  switch (t.kind) {
    case "lot": {
      if (!isLot(t.lot as number)) {
        reasons.push(`${where}: lô ${String(t.lot)} không có trên bàn`);
        return null;
      }
      const out: LotTransfer = { kind: "lot", lot: t.lot as number, from, to };
      return Object.freeze(out);
    }
    case "tile": {
      if (typeof t.shop !== "string" || shopIndex(t.shop) < 0) {
        reasons.push(`${where}: không có loại cửa hàng "${String(t.shop)}"`);
        return null;
      }
      if (!Number.isInteger(t.count) || (t.count as number) < 1) {
        reasons.push(`${where}: số ô phải là số nguyên dương`);
        return null;
      }
      const out: TileTransfer = { kind: "tile", shop: t.shop, count: t.count as number, from, to };
      return Object.freeze(out);
    }
    case "money": {
      const amount = t.amount as number;
      if (!Number.isInteger(amount) || amount < MONEY_UNIT || amount % MONEY_UNIT !== 0) {
        reasons.push(`${where}: số tiền phải là bội dương của ${MONEY_UNIT}, nhận ${String(t.amount)}`);
        return null;
      }
      const out: MoneyTransfer = { kind: "money", amount, from, to };
      return Object.freeze(out);
    }
    default:
      reasons.push(`${where}: kind phải là lot, tile hoặc money`);
      return null;
  }
}

/**
 * Places by score, ties broken by shop tiles on the board (both higher is better). Competition ranking: seats
 * still tied share a place and the next place is skipped. Winners are the seats in first place, ascending.
 */
export function rankSeats(
  score: readonly number[],
  tilesOnBoard: readonly number[],
): { rank: number[]; winners: number[] } {
  const better = (a: number, b: number) =>
    (score[a] as number) > (score[b] as number) ||
    (score[a] === score[b] && (tilesOnBoard[a] as number) > (tilesOnBoard[b] as number));
  const rank = score.map((_, seat) => 1 + score.filter((_, other) => better(other, seat)).length);
  const winners = rank.flatMap((r, seat) => (r === 1 ? [seat] : []));
  return { rank, winners };
}

export class Game {
  readonly config: ResolvedGameConfig;
  /** God view. Drivers and tests may read it; never hand it to a bot. */
  readonly state: GameState;
  readonly seatNames: readonly string[];

  private readonly deckRng: Rng;
  private readonly bagRng: Rng;
  private readonly events: ReplayEvent[] = [];
  private readonly flow: Generator<DecisionRequest, GameResult, Decision>;
  private view: PublicView | null = null;
  private pending: DecisionRequest | null = null;
  private finalResult: GameResult | null = null;

  /** `seatNames[k]` names the player in seat k (a bot name) in the replay. */
  constructor(config: GameConfig, seatNames: readonly string[]) {
    this.config = resolveConfig(config);
    const { players, seed } = this.config;
    if (seatNames.length !== players) throw new RangeError(`cần ${players} tên ghế, nhận ${seatNames.length}`);
    if (seatNames.some((name) => typeof name !== "string" || name.length === 0)) {
      throw new RangeError("tên ghế phải là chuỗi khác rỗng");
    }
    if (!RULES.businessRules.placedTilesNeverMove) {
      throw new Error("engine chỉ hỗ trợ luật ô đã đặt không di chuyển (placed_tiles_never_move: true)");
    }
    // Observations show every hand; with hidden draws they would leak, so refuse rather than leak.
    if (!RULES.tradeRules.tilesRevealedAfterDraw) {
      throw new Error("engine chỉ hỗ trợ luật ô rút ra lật công khai (tiles_revealed_after_draw: true)");
    }
    this.seatNames = Object.freeze([...seatNames]);
    this.deckRng = Rng.create(seed, STREAM.deck);
    this.bagRng = Rng.create(seed, STREAM.bag);

    const bag: number[] = [];
    SHOP_TYPES.forEach((t, i) => {
      for (let k = 0; k < t.copies; k++) bag.push(i);
    });
    this.state = {
      players,
      year: 0,
      phase: "setup",
      money: new Array<number>(players).fill(RULES.startingMoney),
      owner: new Array<number | null>(LOT_COUNT + 1).fill(null),
      shop: new Array<ShopId | null>(LOT_COUNT + 1).fill(null),
      hands: Array.from({ length: players }, () => new Array<number>(SHOP_TYPES.length).fill(0)),
      deck: this.deckRng.shuffle([...ALL_LOTS]),
      bag: this.bagRng.shuffle(bag),
      dealt: new Array<readonly number[] | null>(players).fill(null),
      trades: [],
      incomes: [],
    };
    this.flow = this.play();
    this.advance();
  }

  /** The decision the game waits for, or null when the game is over. */
  get request(): DecisionRequest | null {
    return this.pending;
  }

  /** The result once the game is over, else null. */
  get result(): GameResult | null {
    return this.finalResult;
  }

  get finished(): boolean {
    return this.finalResult !== null;
  }

  /**
   * Answers the pending request. Throws `IllegalActionError` for a decision that breaks the rules and leaves the
   * game waiting on the same request.
   */
  submit(decision: Decision): void {
    const request = this.pending;
    if (request === null) throw new Error("ván đã kết thúc, không còn quyết định nào để trả lời");
    this.advance(this.check(request, decision));
  }

  /** The replay of the finished game. Its events are the game's own objects; copy them before changing them. */
  toReplay(): Replay {
    const result = this.finalResult;
    if (result === null) throw new Error("ván chưa kết thúc");
    return {
      format: REPLAY_FORMAT,
      version: REPLAY_VERSION,
      rules: { spec_version: RULES.specVersion, fingerprint: RULES_FINGERPRINT },
      config: {
        players: this.config.players,
        seed: this.config.seed,
        trade: { max_rounds: this.config.maxTradeRounds, max_parties: this.config.maxOfferParties },
      },
      seats: this.seatNames.map((bot) => ({ bot })),
      events: this.events.slice(),
      result: {
        money: [...result.money],
        tiles_on_board: [...result.tilesOnBoard],
        score: [...result.score],
        rank: [...result.rank],
        winners: [...result.winners],
      },
    };
  }

  // --------------------------------------------------------------------------- flow

  private advance(decision?: Decision): void {
    const step = decision === undefined ? this.flow.next() : this.flow.next(decision);
    if (step.done) {
      this.pending = null;
      this.finalResult = step.value;
    } else {
      this.pending = step.value;
    }
  }

  private observation(seat: number) {
    this.view ??= publicView(this.state);
    return observe(this.state, seat, this.view);
  }

  /** Marks the public part of the state as changed. */
  private touch(): void {
    this.view = null;
  }

  private *play(): Generator<DecisionRequest, GameResult, Decision> {
    const s = this.state;
    for (let year = 1; year <= RULES.endOfGame.afterYear; year++) {
      s.year = year;
      const row = dealRow(s.players, year);
      for (const phase of RULES.phases) {
        s.phase = phase;
        this.touch();
        switch (phase) {
          case "deal_building_cards":
            yield* this.dealPhase(row);
            break;
          case "draw_shop_tiles":
            this.drawPhase(row);
            break;
          case "trade":
            yield* this.tradePhase();
            break;
          case "place_shop_tiles":
            yield* this.placePhase(year === RULES.endOfGame.afterYear);
            break;
          case "earn_income":
            this.incomePhase();
            break;
          case "advance_year":
            break;
        }
        this.events.push({ type: "phase_end", year, phase, state: this.snapshot() });
      }
    }
    s.phase = "over";
    return this.computeResult();
  }

  private *dealPhase(row: DealRow): Generator<DecisionRequest, void, Decision> {
    const s = this.state;
    if (s.deck.length < row.received * s.players) {
      throw new Error(`chồng thẻ lô còn ${s.deck.length} thẻ, không đủ chia ${row.received} thẻ cho ${s.players} người`);
    }
    const hands: number[][] = [];
    for (let seat = 0; seat < s.players; seat++) {
      const hand: number[] = [];
      for (let k = 0; k < row.received; k++) hand.push(s.deck.pop() as number);
      hands.push(hand);
      s.dealt[seat] = Object.freeze(hand.slice());
    }
    this.events.push({ type: "deal", year: s.year, hands });

    const kept: (readonly number[])[] = [];
    for (let seat = 0; seat < s.players; seat++) {
      const dealt = s.dealt[seat] as readonly number[];
      const request: KeepRequest = { kind: "keep", seat, dealt, keep: row.kept, observation: this.observation(seat) };
      const decision = yield request;
      kept.push((decision as Extract<Decision, { kind: "keep" }>).lots);
    }

    for (let seat = 0; seat < s.players; seat++) {
      const keep = kept[seat] as readonly number[];
      for (const lot of keep) s.owner[lot] = seat;
      for (const lot of s.dealt[seat] as readonly number[]) if (!keep.includes(lot)) s.deck.push(lot);
      s.dealt[seat] = null;
      this.events.push({ type: "keep", year: s.year, seat, kept: [...keep] });
    }
    this.deckRng.shuffle(s.deck);
    this.touch();
  }

  private drawPhase(row: DealRow): void {
    const s = this.state;
    if (s.bag.length < row.tiles * s.players) {
      throw new Error(`túi còn ${s.bag.length} ô, không đủ cho ${s.players} người rút ${row.tiles} ô`);
    }
    const tiles: ShopId[][] = [];
    for (let seat = 0; seat < s.players; seat++) {
      const drawn: ShopId[] = [];
      const hand = s.hands[seat] as number[];
      for (let k = 0; k < row.tiles; k++) {
        const t = s.bag.pop() as number;
        hand[t] = (hand[t] ?? 0) + 1;
        drawn.push(SHOP_IDS[t] as ShopId);
      }
      tiles.push(drawn);
    }
    this.events.push({ type: "draw", year: s.year, tiles });
    this.touch();
  }

  private *tradePhase(): Generator<DecisionRequest, void, Decision> {
    const s = this.state;
    const { maxTradeRounds, maxOfferParties } = this.config;
    const first = (s.year - 1) % s.players;
    let passes = 0;
    for (let round = 1; round <= maxTradeRounds && passes < s.players; round++) {
      for (let turn = 0; turn < s.players && passes < s.players; turn++) {
        const seat = (first + turn) % s.players;
        const request: TradeRequest = {
          kind: "trade",
          seat,
          round,
          maxRounds: maxTradeRounds,
          maxParties: maxOfferParties,
          observation: this.observation(seat),
        };
        const decision = (yield request) as Extract<Decision, { kind: "trade" }>;
        const offer = decision.offer;
        if (offer === null) {
          passes++;
          this.events.push({ type: "pass", year: s.year, round, seat });
          continue;
        }
        passes = 0;
        const responses: { readonly seat: number; readonly accept: boolean }[] = [];
        for (const party of partiesOf(offer)) {
          if (party === seat) continue;
          const ask: RespondRequest = {
            kind: "respond",
            seat: party,
            proposer: seat,
            round,
            offer,
            observation: this.observation(party),
          };
          const answer = (yield ask) as Extract<Decision, { kind: "respond" }>;
          responses.push(Object.freeze({ seat: party, accept: answer.accept }));
        }
        const accepted = responses.every((r) => r.accept);
        if (accepted) this.execute(offer);
        const entry: PublicTrade = Object.freeze({
          year: s.year,
          round,
          proposer: seat,
          transfers: offer.transfers,
          responses: Object.freeze(responses),
          accepted,
        });
        s.trades.push(entry);
        this.touch();
        this.events.push({
          type: "offer",
          year: s.year,
          round,
          seat,
          transfers: offer.transfers.map((t) => ({ ...t })),
          responses: responses.map((r) => ({ seat: r.seat, accept: r.accept })),
          accepted,
        });
      }
    }
  }

  private execute(offer: Offer): void {
    const s = this.state;
    for (const t of offer.transfers) {
      if (t.kind === "lot") s.owner[t.lot] = t.to;
      else if (t.kind === "tile") {
        const i = shopIndex(t.shop);
        (s.hands[t.from] as number[])[i] = ((s.hands[t.from] as number[])[i] ?? 0) - t.count;
        (s.hands[t.to] as number[])[i] = ((s.hands[t.to] as number[])[i] ?? 0) + t.count;
      } else {
        s.money[t.from] = (s.money[t.from] ?? 0) - t.amount;
        s.money[t.to] = (s.money[t.to] ?? 0) + t.amount;
      }
    }
  }

  private *placePhase(lastYear: boolean): Generator<DecisionRequest, void, Decision> {
    const s = this.state;
    const chosen: (readonly Placement[])[] = [];
    for (let seat = 0; seat < s.players; seat++) {
      const request: PlaceRequest = { kind: "place", seat, lastYear, observation: this.observation(seat) };
      const decision = (yield request) as Extract<Decision, { kind: "place" }>;
      chosen.push(decision.placements);
    }
    for (let seat = 0; seat < s.players; seat++) {
      const placements = chosen[seat] as readonly Placement[];
      const hand = s.hands[seat] as number[];
      for (const p of placements) {
        s.shop[p.lot] = p.shop;
        const i = shopIndex(p.shop);
        hand[i] = (hand[i] ?? 0) - 1;
      }
      this.events.push({ type: "place", year: s.year, seat, placements: placements.map((p) => ({ ...p })) });
    }
    this.touch();
  }

  private incomePhase(): void {
    const s = this.state;
    const shops = findShops(s.owner, s.shop);
    const totals = incomeBySeat(shops, s.players);
    totals.forEach((amount, seat) => {
      s.money[seat] = (s.money[seat] ?? 0) + amount;
    });
    s.incomes.push(totals);
    this.touch();
    this.events.push({
      type: "income",
      year: s.year,
      shops: shops.map((shop) => ({
        owner: shop.owner,
        shop: shop.shop,
        lots: [...shop.lots],
        complete: shop.complete,
        remainder: shop.remainder,
        income: shop.income,
      })),
      totals: [...totals],
    });
  }

  private snapshot(): ReplaySnapshot {
    const s = this.state;
    return {
      money: [...s.money],
      owner: ALL_LOTS.map((lot) => s.owner[lot] ?? null),
      shop: ALL_LOTS.map((lot) => s.shop[lot] ?? null),
      hands: s.hands.map((counts) => counts.flatMap((n, i) => new Array<ShopId>(n).fill(SHOP_IDS[i] as ShopId))),
      deck: s.deck.length,
      bag: s.bag.length,
    };
  }

  private computeResult(): GameResult {
    const s = this.state;
    const tilesOnBoard = new Array<number>(s.players).fill(0);
    const emptyLots = new Array<number>(s.players).fill(0);
    for (const lot of ALL_LOTS) {
      const who = s.owner[lot];
      if (who === null || who === undefined) continue;
      if (s.shop[lot] === null) emptyLots[who] = (emptyLots[who] ?? 0) + 1;
      else tilesOnBoard[who] = (tilesOnBoard[who] ?? 0) + 1;
    }
    const { unplacedTilesValue, emptyLotsValue } = RULES.endOfGame;
    const score = s.money.map((money, seat) => {
      const unplaced = (s.hands[seat] as number[]).reduce((a, b) => a + b, 0);
      return money + unplaced * unplacedTilesValue + (emptyLots[seat] ?? 0) * emptyLotsValue;
    });
    const { rank, winners } = rankSeats(score, tilesOnBoard);
    return Object.freeze({
      money: Object.freeze([...s.money]),
      tilesOnBoard: Object.freeze(tilesOnBoard),
      score: Object.freeze(score),
      rank: Object.freeze(rank),
      winners: Object.freeze(winners),
    });
  }

  // --------------------------------------------------------------------------- validation

  /** Checks a decision against the pending request and returns a clean copy, or throws IllegalActionError. */
  private check(request: DecisionRequest, decision: Decision): Decision {
    const fail = (reasons: string[]): never => {
      throw new IllegalActionError(request.seat, request.kind, reasons);
    };
    if (decision === null || typeof decision !== "object" || decision.kind !== request.kind) {
      return fail([`cần quyết định loại ${request.kind}`]);
    }
    switch (request.kind) {
      case "keep":
        return { kind: "keep", lots: this.checkKeep(request, decision as Extract<Decision, { kind: "keep" }>, fail) };
      case "trade": {
        const offer = (decision as Extract<Decision, { kind: "trade" }>).offer;
        return { kind: "trade", offer: offer === null ? null : this.checkOffer(request.seat, offer, fail) };
      }
      case "respond": {
        const accept = (decision as Extract<Decision, { kind: "respond" }>).accept;
        if (typeof accept !== "boolean") return fail(["accept phải là true hoặc false"]);
        if (accept) {
          const reasons = this.holdingProblems(request.seat, request.offer);
          if (reasons.length > 0) return fail(reasons);
        }
        return { kind: "respond", accept };
      }
      case "place":
        return {
          kind: "place",
          placements: this.checkPlace(request, decision as Extract<Decision, { kind: "place" }>, fail),
        };
    }
  }

  private checkKeep(
    request: KeepRequest,
    decision: Extract<Decision, { kind: "keep" }>,
    fail: (reasons: string[]) => never,
  ): readonly number[] {
    const lots = decision.lots;
    if (!Array.isArray(lots)) return fail(["lots phải là một danh sách lô"]);
    const reasons: string[] = [];
    if (lots.length !== request.keep) reasons.push(`phải giữ đúng ${request.keep} thẻ, nhận ${lots.length}`);
    const seen = new Set<number>();
    for (const lot of lots) {
      if (!request.dealt.includes(lot)) reasons.push(`lô ${String(lot)} không nằm trong các thẻ được chia`);
      else if (seen.has(lot)) reasons.push(`lô ${lot} giữ hai lần`);
      seen.add(lot);
    }
    if (reasons.length > 0) return fail(reasons);
    return Object.freeze([...lots].sort((a, b) => a - b));
  }

  /** Reasons `seat` does not hold what it gives in `offer` right now; empty when it does. */
  private holdingProblems(seat: number, offer: Offer): string[] {
    const s = this.state;
    const reasons: string[] = [];
    const tiles = new Map<string, number>();
    for (const t of offer.transfers) {
      if (t.from !== seat) continue;
      if (t.kind === "lot" && s.owner[t.lot] !== seat) reasons.push(`ghế ${seat} không giữ lô ${t.lot}`);
      if (t.kind === "tile") tiles.set(t.shop, (tiles.get(t.shop) ?? 0) + t.count);
    }
    for (const [shop, count] of tiles) {
      const have = (s.hands[seat] as number[])[shopIndex(shop)] ?? 0;
      if (count > have) reasons.push(`ghế ${seat} có ${have} ô ${shop}, không đủ đưa ${count}`);
    }
    const paid = moneyPaidBy(offer, seat);
    if (paid > (s.money[seat] ?? 0)) reasons.push(`ghế ${seat} không đủ ${paid} tiền`);
    return reasons;
  }

  private checkOffer(proposer: number, raw: Offer, fail: (reasons: string[]) => never): Offer {
    const s = this.state;
    if (raw === null || typeof raw !== "object" || !Array.isArray(raw.transfers)) {
      return fail(["offer phải có danh sách transfers"]);
    }
    if (raw.transfers.length === 0) return fail(["offer phải có ít nhất một món"]);
    const reasons: string[] = [];
    const transfers: Transfer[] = [];
    raw.transfers.forEach((t, i) => {
      const clean = cleanTransfer(t, s.players, i, reasons);
      if (clean !== null) transfers.push(clean);
    });
    if (reasons.length > 0) return fail(reasons);
    const offer: Offer = Object.freeze({ transfers: Object.freeze(transfers) });

    const parties = partiesOf(offer);
    if (!parties.includes(proposer)) reasons.push(`người đưa offer (ghế ${proposer}) phải là một bên`);
    if (parties.length > this.config.maxOfferParties) {
      reasons.push(`offer có ${parties.length} bên, tối đa ${this.config.maxOfferParties}`);
    }
    const lotsSeen = new Set<number>();
    const tilesGiven = new Map<string, number>();
    for (const t of transfers) {
      if (t.kind === "lot") {
        if (lotsSeen.has(t.lot)) reasons.push(`lô ${t.lot} xuất hiện hơn một lần`);
        lotsSeen.add(t.lot);
        if (s.owner[t.lot] !== t.from) reasons.push(`ghế ${t.from} không giữ lô ${t.lot}`);
        const built = s.shop[t.lot] !== null;
        if (!lotTradable(built)) {
          reasons.push(`luật không cho giao dịch ${built ? "lô đã có cửa hàng" : "lô trống"} (lô ${t.lot})`);
        }
      } else if (t.kind === "tile") {
        if (!isTradable("shop_tile_in_hand")) reasons.push("luật không cho giao dịch ô trên tay");
        const key = `${t.from}:${t.shop}`;
        tilesGiven.set(key, (tilesGiven.get(key) ?? 0) + t.count);
      } else if (!isTradable("money")) {
        reasons.push("luật không cho giao dịch tiền");
      }
    }
    for (const [key, count] of tilesGiven) {
      const [from, shop] = key.split(":") as [string, string];
      const have = (s.hands[Number(from)] as number[])[shopIndex(shop)] ?? 0;
      if (count > have) reasons.push(`ghế ${from} có ${have} ô ${shop}, không đủ đưa ${count}`);
    }
    // The proposer knows its own money; whether another party can pay is that party's call when it answers.
    const paid = moneyPaidBy(offer, proposer);
    if (paid > (s.money[proposer] ?? 0)) reasons.push(`ghế ${proposer} đưa ${paid} tiền nhưng chỉ có ${s.money[proposer]}`);
    if (reasons.length > 0) return fail(reasons);
    return offer;
  }

  private checkPlace(
    request: PlaceRequest,
    decision: Extract<Decision, { kind: "place" }>,
    fail: (reasons: string[]) => never,
  ): readonly Placement[] {
    const s = this.state;
    const seat = request.seat;
    const raw = decision.placements;
    if (!Array.isArray(raw)) return fail(["placements phải là một danh sách"]);
    const reasons: string[] = [];
    const lots = new Set<number>();
    const used = new Map<string, number>();
    const placements: Placement[] = [];
    raw.forEach((p: unknown, i) => {
      const where = `chỗ đặt ${i + 1}`;
      if (p === null || typeof p !== "object") {
        reasons.push(`${where}: không phải object`);
        return;
      }
      const { lot, shop } = p as Record<string, unknown>;
      if (!isLot(lot as number)) {
        reasons.push(`${where}: lô ${String(lot)} không có trên bàn`);
        return;
      }
      if (typeof shop !== "string" || shopIndex(shop) < 0) {
        reasons.push(`${where}: không có loại cửa hàng "${String(shop)}"`);
        return;
      }
      const n = lot as number;
      if (s.owner[n] !== seat) reasons.push(`${where}: lô ${n} không phải của ghế ${seat}`);
      else if (s.shop[n] !== null) reasons.push(`${where}: lô ${n} đã có ô ${s.shop[n]}`);
      if (lots.has(n)) reasons.push(`${where}: lô ${n} được đặt hai lần`);
      lots.add(n);
      used.set(shop, (used.get(shop) ?? 0) + 1);
      placements.push(Object.freeze({ lot: n, shop }));
    });
    for (const [shop, count] of used) {
      const have = (s.hands[seat] as number[])[shopIndex(shop)] ?? 0;
      if (count > have) reasons.push(`ghế ${seat} có ${have} ô ${shop}, không đủ đặt ${count}`);
    }
    if (reasons.length > 0) return fail(reasons);
    return Object.freeze(placements.sort((a, b) => a.lot - b.lot));
  }
}
