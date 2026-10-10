/**
 * Quick-calculation exercises from real game states. A drill takes a seed, plays a game with the engine and the
 * random bots, takes a seeded moment of it (the first trade turn or the placement phase of a year), and asks one
 * question about that position: the marginal value of a lot or a tile to one seat, G of a transfer, the floor,
 * ceiling, fair price or opening of a sale, or the best lot for a tile. Every answer and every number of the worked
 * solution comes from the valuation module (src/valuation); nothing here recomputes a value. The same seed and kind
 * give the same drill. Pure: no DOM, so Vitest covers it.
 */
import { botSeat } from "../../bots/index.ts";
import { decide, type Agent } from "../../engine/agent.ts";
import { districtOf, neighboursOf, SHOP_IDS, SHOP_TYPES, shopType, type ShopId } from "../../engine/board.ts";
import { Game } from "../../engine/game.ts";
import { Rng, STREAM, isSeed } from "../../engine/rng.ts";
import type { LotTransfer, Observation, TileTransfer } from "../../engine/types.ts";
import { RULES } from "../../rules/index.ts";
import {
  Rational,
  applyPlacements,
  applyTransfers,
  dealPricesOf,
  itemValue,
  openingFor,
  positionOf,
  remainingOf,
  seatPlan,
  shopYearIncome,
  transferValue,
  type DealPrices,
  type Item,
  type PlacementPlan,
  type Position,
  type Role,
} from "../../valuation/index.ts";
import { numberText, phaseLabel, seatLabel, shopName, yearLabel } from "./labels.ts";

// ----------------------------------------------------------------------------- kinds

export type DrillKind = "marginal" | "surplus" | "placement" | "floor" | "ceiling" | "fair" | "opening";

/** Every kind, in the order a fresh set of Leitner boxes asks them. */
export const DRILL_KINDS: readonly DrillKind[] = Object.freeze([
  "marginal",
  "surplus",
  "placement",
  "floor",
  "ceiling",
  "fair",
  "opening",
]);

export const DRILL_KIND_LABELS: Readonly<Record<DrillKind, string>> = Object.freeze({
  marginal: "Giá trị biên",
  surplus: "G của chuyển giao",
  placement: "Chỗ đặt ô",
  floor: "Sàn",
  ceiling: "Trần",
  fair: "Giá chia đôi",
  opening: "Giá mở",
});

export function isDrillKind(value: unknown): value is DrillKind {
  return typeof value === "string" && (DRILL_KINDS as readonly string[]).includes(value);
}

// ----------------------------------------------------------------------------- drills

/** The game moment a drill is taken from; `observationAt` plays it again. */
export interface DrillSource {
  readonly players: number;
  readonly gameSeed: number;
  /** Bot of every seat, as npm run sim names them: the game is the one npm run sim plays with this seed. */
  readonly bots: readonly string[];
  readonly year: number;
  /** The first trade turn of the year, or the placement phase of the year. */
  readonly phase: "trade" | "place_shop_tiles";
}

/** What a drill asks, in terms of the valuation module. */
export type DrillTask =
  | { readonly kind: "marginal"; readonly item: Item; readonly seat: number }
  | { readonly kind: "surplus"; readonly transfer: LotTransfer | TileTransfer }
  | { readonly kind: "placement"; readonly seat: number; readonly shop: ShopId }
  | {
      readonly kind: "floor" | "ceiling" | "fair" | "opening";
      readonly item: Item;
      readonly seller: number;
      readonly buyer: number;
      /** Weight each side puts on the other: 1/(N - 1), the uniform weights. */
      readonly lambda: Rational;
      /** Whose opening an "opening" drill asks for. */
      readonly role: Role;
    };

/** The tile type a drill asks about, if it asks about a tile, for its icon next to the question. */
export function drillShop(task: DrillTask): ShopId | null {
  switch (task.kind) {
    case "placement":
      return task.shop;
    case "surplus":
      return task.transfer.kind === "tile" ? task.transfer.shop : null;
    default:
      return task.item.kind === "tile" ? task.item.shop : null;
  }
}

export type DrillAnswer =
  | {
      readonly type: "number";
      readonly value: Rational;
      /** Answers within this distance of `value` count as right. */
      readonly tolerance: Rational;
      /** Thousands a year, or thousands over the rest of the game. */
      readonly unit: "perYear" | "total";
    }
  | {
      readonly type: "lot";
      /** Every lot that reaches the best income. */
      readonly lots: readonly number[];
      /** The lots to choose from. */
      readonly choices: readonly number[];
    };

export interface Drill {
  readonly seed: number;
  readonly kind: DrillKind;
  readonly source: DrillSource;
  readonly position: Position;
  /** Incomes still to be paid at the position. */
  readonly R: number;
  readonly task: DrillTask;
  /** One line on the game moment. */
  readonly context: string;
  readonly prompt: string;
  /** The formula to use, shown on request. */
  readonly hint: string;
  /** Seats the question is about, for the colour tags. */
  readonly roles: readonly { readonly label: string; readonly seat: number }[];
  /** Lots the question names, ringed on the board. */
  readonly focusLots: readonly number[];
  readonly answer: DrillAnswer;
  /** The worked solution, one line per step. */
  readonly steps: readonly string[];
}

const LAST_YEAR = RULES.endOfGame.afterYear;
const YEARS = Array.from({ length: LAST_YEAR }, (_, i) => i + 1);
const PLAYER_COUNTS = Array.from({ length: RULES.players.max - RULES.players.min + 1 }, (_, i) => RULES.players.min + i);
/** Bot of the games drills come from. Fixed, so a seed keeps its drill when bots are added. */
const SOURCE_BOT = "random";
/** Games tried before a seed gives up; each game offers one moment per year. */
const MAX_ATTEMPTS = 40;
/** Share of drills that look for a rich item: one worth more than a lone tile to someone. */
const RICH_SHARE = 0.8;
/** Games searched for a rich item before any item will do. */
const RICH_ATTEMPTS = 3;
/** Chance to keep a sale that is not worth doing (a <= l) once any item will do. */
const KEEP_UNWORTHY = 0.15;
/** Price answers count as right within half a thousand: the nearest integer is right. */
const PRICE_TOLERANCE = Rational.fraction(1, 2);
/**
 * Largest hand and most empty lots of a seat a question is about. A bigger hand is more than a person plans in
 * their head at the table, and its best-placement search is what makes a drill slow to build.
 */
const MAX_HAND = 8;
const MAX_EMPTY_LOTS = 6;
/** Most placement changes a worked step lists between two plans. */
const MAX_LISTED_MOVES = 4;
/** Yearly income of a lone tile (Table 2); an item worth more than this to someone joins or completes a shop. */
const LONE = Math.max(...SHOP_TYPES.map((t) => shopYearIncome(1, t.size)));

/** Plays the source game and hands each year's moment of `phase` to `visit` until it returns true. */
function playMoments(
  players: number,
  gameSeed: number,
  bots: readonly string[],
  phase: DrillSource["phase"],
  visit: (obs: Observation) => boolean,
): void {
  const game = new Game({ players, seed: gameSeed }, bots);
  const agents: Agent[] = bots.map((name, seat) =>
    botSeat(name).create({ seat, players, rng: Rng.create(gameSeed, STREAM.bot + seat) }),
  );
  const wanted = phase === "trade" ? "trade" : "place";
  let year = 0;
  for (let r = game.request; r !== null; r = game.request) {
    if (r.kind === wanted && r.observation.year > year) {
      year = r.observation.year;
      if (visit(r.observation)) return;
    }
    game.submit(decide(agents[r.seat] as Agent, r));
  }
}

/** The observation of the first seat asked at the moment of `source`. */
export function observationAt(source: DrillSource): Observation {
  const found: Observation[] = [];
  playMoments(source.players, source.gameSeed, source.bots, source.phase, (obs) => {
    if (obs.year === source.year) found.push(obs);
    return found.length > 0;
  });
  const obs = found[0];
  if (obs === undefined) throw new RangeError(`ván seed ${source.gameSeed} không có pha ${source.phase} ở năm ${source.year}`);
  return obs;
}

/** The drill of `kind` for `seed`. Throws for a seed outside 0..2^32 - 1. */
export function generateDrill(seed: number, kind: DrillKind): Drill {
  if (!isSeed(seed)) throw new RangeError(`seed phải là số nguyên từ 0 tới 4294967295, nhận ${seed}`);
  const wantRich = Rng.create(seed, 0).chance(RICH_SHARE);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rng = Rng.create(seed, attempt + 1);
    const players = rng.pick(PLAYER_COUNTS);
    const gameSeed = rng.nextU32();
    const bots = new Array<string>(players).fill(SOURCE_BOT);
    const phase = kind === "placement" ? "place_shop_tiles" : "trade";
    const moments: Observation[] = [];
    playMoments(players, gameSeed, bots, phase, (obs) => {
      moments.push(obs);
      return false;
    });
    const strict = wantRich && attempt < RICH_ATTEMPTS;
    for (const year of rng.shuffle(YEARS.slice())) {
      const obs = moments[year - 1];
      if (obs === undefined) continue;
      const position = positionOf(obs);
      const built = BUILDERS[kind](position, rng, strict);
      if (built === null) continue;
      const source: DrillSource = { players, gameSeed, bots, year, phase };
      const R = remainingOf(position);
      return { seed, kind, source, position, R, context: contextOf(source, R), ...built };
    }
  }
  throw new Error(`không sinh được câu ${DRILL_KIND_LABELS[kind]} từ seed ${seed}`);
}

/** The drill's board as the visualizer draws it: owner and tile of every lot, index lot - 1. */
export function boardOf(pos: Position): { owner: (number | null)[]; shop: (ShopId | null)[] } {
  return {
    owner: pos.owner.slice(1),
    shop: pos.shopAt.slice(1).map((t) => (t < 0 ? null : (SHOP_IDS[t] as ShopId))),
  };
}

// ----------------------------------------------------------------------------- answers

/** Reads an answer typed as "93", "-40", "280/3", "93,3" or "$93k". Null when it is not a number. */
export function parseAnswer(text: string): Rational | null {
  const cleaned = text
    .trim()
    .replace(/[\s$]/g, "")
    .replace(/k$/i, "")
    .replace(/−/g, "-")
    .replace(/^\+/, "")
    .replace(",", ".");
  if (cleaned === "") return null;
  try {
    return Rational.parse(cleaned);
  } catch {
    return null;
  }
}

export type Verdict =
  | { readonly ok: true; readonly correct: boolean; readonly given: string }
  | { readonly ok: false; readonly message: string };

/** Grades `input`: a number for a number answer, a lot number for a lot answer. */
export function grade(drill: Drill, input: string): Verdict {
  const answer = drill.answer;
  if (answer.type === "lot") {
    const lot = Number(input.trim());
    if (!answer.choices.includes(lot)) return { ok: false, message: "Chọn một lô trống của ghế này." };
    return { ok: true, correct: answer.lots.includes(lot), given: `lô ${lot}` };
  }
  const value = parseAnswer(input);
  if (value === null) return { ok: false, message: "Nhập một số, ví dụ 40, -20, 280/3 hoặc 93,3." };
  return { ok: true, correct: value.sub(answer.value).abs().le(answer.tolerance), given: numberText(value) };
}

/** The right answer as the page writes it. */
export function answerText(drill: Drill): string {
  const answer = drill.answer;
  if (answer.type === "lot") return answer.lots.map((lot) => `lô ${lot}`).join(" hoặc ");
  return `${numberText(answer.value)} ${answer.unit === "perYear" ? "nghìn đô mỗi năm" : "nghìn đô"}`;
}

export { numberText };

// ----------------------------------------------------------------------------- text helpers

/** A number inside a formula: negative ones in parentheses. */
function n(value: Rational | number): string {
  const r = Rational.of(value);
  return r.sign() < 0 ? `(${r.toString()})` : r.toString();
}

function contextOf(source: DrillSource, R: number): string {
  return (
    `Ván ${source.players} người, bot ${SOURCE_BOT}, seed ván ${source.gameSeed}; năm ${yearLabel(source.year)} ` +
    `(năm ${source.year} của ${LAST_YEAR}), pha ${phaseLabel(source.phase)}: còn R = ${R} lần nhận thu nhập.`
  );
}

function shopText(shop: ShopId): string {
  return `${shopName(shop)} (cỡ ${shopType(shop).size})`;
}

function itemText(pos: Position, item: Item): string {
  if (item.kind === "tile") return `một ô ${shopText(item.shop)}`;
  const t = pos.shopAt[item.lot] ?? -1;
  const tile = t < 0 ? "trống" : `có ô ${shopText(SHOP_IDS[t] as ShopId)}`;
  return `lô ${item.lot} (khu ${districtOf(item.lot)}, ${tile})`;
}

/** "I = 70: trên bàn 50, đặt thêm Photo lên lô 12" for a placement plan. */
function planText(symbol: string, plan: PlacementPlan): string {
  const placed = plan.placements.map((p) => `${shopName(p.shop)} lên lô ${p.lot}`);
  if (placed.length === 0) return `${symbol} = ${plan.income}: các tiệm trên bàn, không đặt thêm ô nào.`;
  return `${symbol} = ${plan.income}: trên bàn ${plan.current}, đặt thêm ${placed.join(", ")}.`;
}

/** The transfer that moves one of `item` from `from` to `to`. */
function moveOf(item: Item, from: number, to: number): LotTransfer | TileTransfer {
  return item.kind === "lot"
    ? { kind: "lot", lot: item.lot, from, to }
    : { kind: "tile", shop: item.shop, count: 1, from, to };
}

/** "Photo lên lô 12" for every placement of `plan` that `other` does not make. */
function placementsOnlyIn(plan: PlacementPlan, other: PlacementPlan): string[] {
  const key = (p: { lot: number; shop: ShopId }) => `${p.lot}:${p.shop}`;
  const there = new Set(other.placements.map(key));
  return plan.placements.filter((p) => !there.has(key(p))).map((p) => `${shopName(p.shop)} lên lô ${p.lot}`);
}

/**
 * The best plans of `seat` before and after `move`, as worked lines, or null when a plan is not exact (a hand too
 * large for the search), since the solution would then not be the optimum.
 */
function planSteps(pos: Position, move: LotTransfer | TileTransfer, seat: number, who: string) {
  const before = seatPlan(pos, seat);
  const after = seatPlan(applyTransfers(pos, [move]), seat);
  if (!before.exact || !after.exact) return null;
  const dropped = placementsOnlyIn(before, after);
  const added = placementsOnlyIn(after, before);
  // Equal plans can place the same tiles on other lots; a long list of such moves says nothing, so it is left out.
  const moves = dropped.length + added.length <= MAX_LISTED_MOVES;
  const changes = [
    before.current === after.current ? "" : `tiệm trên bàn ${before.current} thành ${after.current}`,
    moves && dropped.length > 0 ? `bỏ ${dropped.join(", ")}` : "",
    moves && added.length > 0 ? `thêm ${added.join(", ")}` : "",
  ].filter((c) => c !== "");
  return {
    before,
    after,
    lines: [
      `${who} bây giờ, theo phương án đặt ô tốt nhất: ${planText("I⁰", before)}`,
      `${who} sau khi ${move.from === seat ? "bỏ" : "nhận"} món này: ${planText("I¹", after)}`,
      ...(changes.length === 0 ? [] : [`Chỗ khác nhau: ${changes.join("; ")}.`]),
    ],
  };
}

function check(condition: boolean, what: string): void {
  if (!condition) throw new Error(`lời giải không khớp mô-đun định giá: ${what}`);
}

/** Tiles of type index `t` in the seat's hand. */
function inHand(pos: Position, seat: number, t: number): number {
  return pos.hands[seat]?.[t] ?? 0;
}

/** The seat's hand and empty lots are small enough to plan by hand (see MAX_HAND). */
function manageable(pos: Position, seat: number): boolean {
  const hand = (pos.hands[seat] ?? []).reduce((a, c) => a + c, 0);
  const empties = pos.owner.filter((o, lot) => lot > 0 && o === seat && pos.shopAt[lot] === -1).length;
  return hand <= MAX_HAND && empties <= MAX_EMPTY_LOTS;
}

/**
 * Whether `lot` may be worth more than a lone tile to `seat`: some tile type the seat could have on the lot (the
 * one on it, or one from hand on an empty lot) also sits, or could be placed, on a lot of the seat next to it. Only
 * a guide for where to look first; the value itself always comes from the valuation module.
 */
function lotMayBeRich(pos: Position, lot: number, seat: number): boolean {
  const onLot = pos.shopAt[lot] ?? -1;
  return neighboursOf(lot).some((y) => {
    if (pos.owner[y] !== seat) return false;
    const onY = pos.shopAt[y] ?? -1;
    if (onY >= 0) return onLot === onY || (onLot < 0 && inHand(pos, seat, onY) > 0);
    if (onLot >= 0) return inHand(pos, seat, onLot) > 0;
    return SHOP_IDS.some((_, t) => inHand(pos, seat, t) >= 2);
  });
}

/**
 * Whether a tile of type index `t` may be worth more than a lone tile to `seat`: an empty lot of the seat touches
 * a lot of the seat holding that type, or another empty lot of the seat. A guide only, as for lots.
 */
function tileMayBeRich(pos: Position, t: number, seat: number): boolean {
  return pos.owner.some(
    (o, lot) =>
      lot > 0 &&
      o === seat &&
      pos.shopAt[lot] === -1 &&
      neighboursOf(lot).some((y) => pos.owner[y] === seat && (pos.shopAt[y] === t || pos.shopAt[y] === -1)),
  );
}

/**
 * Candidates in the order to try them: when `strict`, only those that may be rich; otherwise usually those
 * first, now and then the others first, so plain questions (a lone tile, a lot worth nothing) still come up.
 */
function ordered<T>(rng: Rng, list: readonly T[], mayBeRich: (c: T) => boolean, strict: boolean): T[] {
  const good = rng.shuffle(list.filter(mayBeRich));
  if (strict) return good;
  const rest = rng.shuffle(list.filter((c) => !mayBeRich(c)));
  return rng.chance(RICH_SHARE) ? [...good, ...rest] : [...rest, ...good];
}

/** One of an item moving from a holder to another seat. */
interface Deal {
  readonly item: Item;
  readonly from: number;
  readonly to: number;
  /** A side may value the item above a lone tile. */
  readonly near: boolean;
}

/** Every item some seat holds, moving from each of its holders to each other seat. */
function dealsOf(pos: Position): Deal[] {
  const deals: Deal[] = [];
  const seats = Array.from({ length: pos.players }, (_, k) => k);
  pos.owner.forEach((from, lot) => {
    if (lot === 0 || from === null) return;
    const item: Item = { kind: "lot", lot };
    for (const to of seats) {
      if (to !== from) deals.push({ item, from, to, near: lotMayBeRich(pos, lot, from) || lotMayBeRich(pos, lot, to) });
    }
  });
  SHOP_IDS.forEach((shop, t) => {
    const item: Item = { kind: "tile", shop };
    for (const from of seats) {
      if ((pos.hands[from]?.[t] ?? 0) === 0) continue;
      for (const to of seats) {
        if (to !== from) deals.push({ item, from, to, near: tileMayBeRich(pos, t, from) || tileMayBeRich(pos, t, to) });
      }
    }
  });
  return deals;
}

type Built = Omit<Drill, "seed" | "kind" | "source" | "position" | "R" | "context">;

// ----------------------------------------------------------------------------- builders

function buildMarginal(pos: Position, rng: Rng, strict: boolean): Built | null {
  const asks: { item: Item; seat: number; holders: readonly number[]; near: boolean }[] = [];
  const seats = Array.from({ length: pos.players }, (_, k) => k);
  pos.owner.forEach((owner, lot) => {
    if (lot === 0 || owner === null) return;
    for (const seat of seats) {
      asks.push({ item: { kind: "lot", lot }, seat, holders: [owner], near: lotMayBeRich(pos, lot, seat) });
    }
  });
  SHOP_IDS.forEach((shop, t) => {
    const holders = seats.filter((k) => (pos.hands[k]?.[t] ?? 0) > 0);
    if (holders.length === 0) return;
    for (const seat of seats) asks.push({ item: { kind: "tile", shop }, seat, holders, near: tileMayBeRich(pos, t, seat) });
  });
  for (const { item, seat, holders } of ordered(rng, asks, (a) => a.near, strict)) {
    if (!manageable(pos, seat)) continue;
    const value = itemValue(pos, item, seat);
    if (strict && value <= LONE) continue;
    const holding = holders.includes(seat);
    const other = holding ? (seat + 1) % pos.players : (holders[0] as number);
    const move = holding ? moveOf(item, seat, other) : moveOf(item, other, seat);
    const who = seatLabel(seat);
    const plan = planSteps(pos, move, seat, `Thu nhập năm tốt nhất của ${who}`);
    if (plan === null) continue;
    const diff = holding ? plan.before.income - plan.after.income : plan.after.income - plan.before.income;
    check(diff === value, `m của ${who}`);
    const thing = itemText(pos, item);
    const whose =
      item.kind === "lot" ? `của ${seatLabel(other)}` : `(loại ${holders.map(seatLabel).join(", ")} đang có trên tay)`;
    return {
      task: { kind: "marginal", item, seat },
      prompt: holding
        ? `${who} đang giữ ${thing}. Nếu ${who} bỏ món này, thu nhập năm tốt nhất của ${who} giảm bao nhiêu nghìn đô?`
        : `Với ${who}, ${thing} ${whose} đáng bao nhiêu nghìn đô mỗi năm?`,
      hint:
        "m = thu nhập năm tốt nhất khi có món trừ khi không có món. Mốc là phương án đặt mọi ô trên tay lên các lô " +
        "trống cho tốt nhất, không phải bàn như đang thấy. Lô mang theo ô đang đặt trên nó.",
      roles: [{ label: holding ? "Người giữ" : "Người nhận", seat }],
      focusLots: item.kind === "lot" ? [item.lot] : [],
      answer: { type: "number", value: Rational.of(value), tolerance: Rational.ZERO, unit: "perYear" },
      steps: [
        ...plan.lines,
        holding
          ? `m = I⁰ − I¹ = ${plan.before.income} − ${plan.after.income} = ${value} nghìn đô mỗi năm.`
          : `m = I¹ − I⁰ = ${plan.after.income} − ${plan.before.income} = ${value} nghìn đô mỗi năm.`,
      ],
    };
  }
  return null;
}

function buildSurplus(pos: Position, rng: Rng, strict: boolean): Built | null {
  const R = remainingOf(pos);
  for (const { item, from, to } of ordered(rng, dealsOf(pos), (d) => d.near, strict)) {
    if (!manageable(pos, from) || !manageable(pos, to)) continue;
    const move = moveOf(item, from, to);
    const value = transferValue(pos, move);
    if (strict && value.gain <= LONE && value.loss <= LONE) continue;
    const giver = planSteps(pos, move, from, `Thu nhập năm tốt nhất của ${seatLabel(from)}`);
    const taker = planSteps(pos, move, to, `Thu nhập năm tốt nhất của ${seatLabel(to)}`);
    if (giver === null || taker === null) continue;
    check(giver.before.income - giver.after.income === value.loss, "phần người cho mất");
    check(taker.after.income - taker.before.income === value.gain, "phần người nhận được");
    return {
      task: { kind: "surplus", transfer: move },
      prompt:
        `${seatLabel(from)} chuyển ${itemText(pos, item)} cho ${seatLabel(to)}, chưa tính tiền. ` +
        `G của chuyển giao này, trên phần còn lại của ván, là bao nhiêu nghìn đô?`,
      hint: "G = R × (m người nhận − m người cho): thu nhập hai bên cộng lại tăng thêm bao nhiêu từ giờ tới hết ván.",
      roles: [
        { label: "Người cho", seat: from },
        { label: "Người nhận", seat: to },
      ],
      focusLots: item.kind === "lot" ? [item.lot] : [],
      answer: { type: "number", value: Rational.of(value.G), tolerance: Rational.ZERO, unit: "total" },
      steps: [
        `R = ${R}: năm ${yearLabel(pos.year)} còn ${R} lần nhận thu nhập, tính cả năm nay vì giao dịch diễn ra trước pha thu nhập.`,
        ...giver.lines,
        `${seatLabel(from)} mất m = ${giver.before.income} − ${giver.after.income} = ${value.loss} mỗi năm.`,
        ...taker.lines,
        `${seatLabel(to)} được m = ${taker.after.income} − ${taker.before.income} = ${value.gain} mỗi năm.`,
        `G = R × (được − mất) = ${R} × (${value.gain} − ${value.loss}) = ${value.G} nghìn đô.`,
      ],
    };
  }
  return null;
}

function buildPlacement(pos: Position, rng: Rng, strict: boolean): Built | null {
  const asks: { seat: number; shop: ShopId; empties: number[]; joins: boolean }[] = [];
  for (let seat = 0; seat < pos.players; seat++) {
    const empties = pos.owner.flatMap((o, lot) => (lot > 0 && o === seat && pos.shopAt[lot] === -1 ? [lot] : []));
    if (empties.length < 2 || !manageable(pos, seat)) continue;
    // When no empty lot touches another lot of the seat, every tile placed is a lone shop and every lot is as good.
    if (!empties.some((lot) => neighboursOf(lot).some((y) => pos.owner[y] === seat))) continue;
    SHOP_IDS.forEach((shop, t) => {
      if (inHand(pos, seat, t) === 0) return;
      // The tile itself can join something: a shop of its type next to an empty lot, or a second such tile in hand
      // for two empty lots side by side. Such questions usually have few right lots, so they come first.
      const joins = empties.some((lot) =>
        neighboursOf(lot).some(
          (y) => pos.owner[y] === seat && (pos.shopAt[y] === t || (pos.shopAt[y] === -1 && inHand(pos, seat, t) >= 2)),
        ),
      );
      asks.push({ seat, shop, empties, joins });
    });
  }
  for (const { seat, shop, empties } of ordered(rng, asks, (a) => a.joins, strict)) {
    const best = seatPlan(pos, seat);
    if (!best.exact) continue;
    const forced = empties.map((lot) => seatPlan(applyPlacements(pos, seat, [{ lot, shop }]), seat));
    if (forced.some((p) => !p.exact)) continue;
    const incomes = forced.map((p) => p.income);
    const top = Math.max(...incomes);
    if (top === Math.min(...incomes)) continue;
    const lots = empties.filter((_, i) => incomes[i] === top);
    // A rich question: at most half of the lots are right, so guessing rarely pays.
    if (strict && 2 * lots.length > empties.length) continue;
    const who = seatLabel(seat);
    const name = shopName(shop);
    return {
      task: { kind: "placement", seat, shop },
      prompt:
        `${who} có ô ${shopText(shop)} trên tay. Đặt ô này lên lô trống nào của ${who} thì thu nhập năm cao nhất, ` +
        `khi các ô còn lại trên tay cũng đặt cho tốt nhất?`,
      hint:
        "Thử từng lô: đặt ô lên lô đó, đặt nốt các ô khác cho tốt nhất, so thu nhập năm. Ô kề tiệm cùng loại của mình " +
        "thì nối vào, chỉ trong cùng khu; một lô cũng có thể đáng giữ cho ô khác trên tay.",
      roles: [{ label: "Người đặt", seat }],
      focusLots: [],
      answer: { type: "lot", lots, choices: empties },
      steps: [
        `Không ép gì, phương án tốt nhất của ${who}: ${planText("I", best)}`,
        ...empties.map((lot, i) => {
          const plan = forced[i] as PlacementPlan;
          const mark = lots.includes(lot) ? " Cao nhất." : "";
          return `${name} lên lô ${lot} (khu ${districtOf(lot)}): ${planText("I", plan)}${mark}`;
        }),
        `Đặt ${name} lên ${lots.map((l) => `lô ${l}`).join(" hoặc ")}: thu nhập năm ${top} nghìn đô.`,
      ],
    };
  }
  return null;
}

const PRICE_ASK: Readonly<Record<"floor" | "ceiling" | "fair", string>> = {
  floor: "Sàn của người bán (giá thấp nhất mà người bán còn lời tương đối)",
  ceiling: "Trần của người mua (giá cao nhất mà người mua còn lời tương đối)",
  fair: "Giá chia đôi (hai bên lời W bằng nhau)",
};

function priceLines(prices: DealPrices, lambda: Rational, kind: Drill["kind"], role: Role): string[] {
  const { a, l } = prices;
  const one = lambda.add(1);
  // 1 + λ is a fraction such as 4/3; parentheses keep "/ (4/3)" from reading as "/ 4 / 3".
  const by = one.isInteger() ? one.toString() : `(${one.toString()})`;
  const ceiling = `Trần = (a + λ × l) / (1 + λ) = (${n(a)} + ${lambda} × ${n(l)}) / ${by} = ${numberText(prices.ceiling)}.`;
  const floor = `Sàn = (l + λ × a) / (1 + λ) = (${n(l)} + ${lambda} × ${n(a)}) / ${by} = ${numberText(prices.floor)}.`;
  const fair = `Giá chia đôi = (a + l) / 2 = (${n(a)} + ${n(l)}) / 2 = ${numberText(prices.fair)}.`;
  if (kind === "floor") return [floor];
  if (kind === "ceiling") return [ceiling];
  if (kind === "fair") return [fair];
  if (role === "buyer") {
    return [
      floor,
      fair,
      `Người mua mở ở sàn cộng 1/4 quãng tới giá chia đôi: ${n(prices.floor)} + 1/4 × (${n(prices.fair)} − ` +
        `${n(prices.floor)}) = ${numberText(prices.openingAsBuyer)}.`,
    ];
  }
  return [
    ceiling,
    fair,
    `Người bán mở ở trần trừ 1/4 quãng về giá chia đôi: ${n(prices.ceiling)} − 1/4 × (${n(prices.ceiling)} − ` +
      `${n(prices.fair)}) = ${numberText(prices.openingAsSeller)}.`,
  ];
}

function buildPrice(kind: "floor" | "ceiling" | "fair" | "opening") {
  return (pos: Position, rng: Rng, strict: boolean): Built | null => {
    const R = remainingOf(pos);
    const lambda = Rational.fraction(1, pos.players - 1);
    for (const { item, from: seller, to: buyer } of ordered(rng, dealsOf(pos), (d) => d.near, strict)) {
      if (!manageable(pos, seller) || !manageable(pos, buyer)) continue;
      const prices = dealPricesOf(pos, item, seller, buyer, { buyer: lambda, seller: lambda });
      // A sale the buyer gains from, worth doing (a > l) unless any item will do, and even then mostly.
      if (prices.a.sign() <= 0) continue;
      if (!prices.worthDoing && (strict || !rng.chance(KEEP_UNWORTHY))) continue;
      if (strict && prices.a.le(R * LONE) && prices.l.le(R * LONE)) continue;
      const move = moveOf(item, seller, buyer);
      const sell = planSteps(pos, move, seller, `Thu nhập năm tốt nhất của người bán ${seatLabel(seller)}`);
      const buy = planSteps(pos, move, buyer, `Thu nhập năm tốt nhất của người mua ${seatLabel(buyer)}`);
      if (sell === null || buy === null) continue;
      const mSeller = sell.before.income - sell.after.income;
      const mBuyer = buy.after.income - buy.before.income;
      check(prices.l.eq(R * mSeller) && prices.a.eq(R * mBuyer), "a và l của thương vụ");
      const role: Role = rng.chance(0.5) ? "buyer" : "seller";
      const value =
        kind === "opening"
          ? openingFor(prices, role)
          : kind === "floor"
            ? prices.floor
            : kind === "ceiling"
              ? prices.ceiling
              : prices.fair;
      const ask =
        kind === "opening"
          ? `Bạn là ${role === "buyer" ? `người mua ${seatLabel(buyer)}` : `người bán ${seatLabel(seller)}`}: mở giá ở mức nào, tính bằng nghìn đô?`
          : `${PRICE_ASK[kind]} là bao nhiêu nghìn đô?`;
      return {
        task: { kind, item, seller, buyer, lambda, role },
        prompt:
          `${seatLabel(seller)} bán ${itemText(pos, item)} cho ${seatLabel(buyer)}. Hai bên cùng đặt λ = ${lambda} ` +
          `(trọng số đều, ${pos.players} người). ${ask}`,
        hint:
          "a = R × m của người mua, l = R × m của người bán. Trần = (a + λl)/(1 + λ), sàn = (l + λa)/(1 + λ), " +
          "giá chia đôi = (a + l)/2. Người mua mở ở sàn cộng 1/4 quãng tới giá chia đôi; người bán mở ở trần trừ 1/4 " +
          "quãng về giá chia đôi. Lệch không quá 1/2 nghìn đô vẫn tính là đúng.",
        roles: [
          { label: "Người bán", seat: seller },
          { label: "Người mua", seat: buyer },
        ],
        focusLots: item.kind === "lot" ? [item.lot] : [],
        answer: { type: "number", value, tolerance: PRICE_TOLERANCE, unit: "total" },
        steps: [
          `R = ${R}: năm ${yearLabel(pos.year)} còn ${R} lần nhận thu nhập, tính cả năm nay.`,
          ...buy.lines,
          `Người mua được a = R × (I¹ − I⁰) = ${R} × ${n(mBuyer)} = ${prices.a}.`,
          ...sell.lines,
          `Người bán mất l = R × (I⁰ − I¹) = ${R} × ${n(mSeller)} = ${prices.l}.`,
          `λ = 1/(N − 1) = ${lambda}.`,
          ...priceLines(prices, lambda, kind, role),
        ],
      };
    }
    return null;
  };
}

const BUILDERS: Readonly<Record<DrillKind, (pos: Position, rng: Rng, strict: boolean) => Built | null>> = {
  marginal: buildMarginal,
  surplus: buildSurplus,
  placement: buildPlacement,
  floor: buildPrice("floor"),
  ceiling: buildPrice("ceiling"),
  fair: buildPrice("fair"),
  opening: buildPrice("opening"),
};
