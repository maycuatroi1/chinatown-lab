/**
 * The policy bot: the trading procedure of ../chinatown-harness/research/chien-thuat-thuong-luong.md, plus how it
 * keeps building cards and places tiles, with every heuristic number read from a `PolicyParams` vector. The
 * heuristic bot is this bot with the default vector; the parametric bot is this bot with any vector.
 *
 * Every value comes from the valuation module (src/valuation): marginal values, surplus G, delta V and W of an
 * offer, floor, ceiling, fair price and opening, chain and block terms, draw odds. What the bot adds is an option
 * model (the hook `valueOffer` takes for delta O), the choice of which deals to try, and the concession schedule.
 *
 * On a trade turn the bot follows the playbook:
 *   1. the value table of every lot and tile for every seat (`valueTable`);
 *   2. the opportunities: sales, purchases, swaps and chains B -> bot -> C made as one three-party trade, ranked by
 *      the score (1 - lambda) G / 2, with priority to items that complete or join a shop and to swaps where both
 *      sides do, a block bonus lambda G for buying what another seat would gain from, and an auction when two seats
 *      want the bot's item;
 *   3. for the best few, the exact delta V of the offer and the price zone: it opens at the partner's limit plus a
 *      share of the way to the fair price, and concedes toward the fair price, then toward its own limit, each time
 *      the same deal was rejected this year; in the last year it concedes faster, since what it cannot place is
 *      worth nothing after the game;
 *   4. it proposes the deal with the highest W when that W clears the threshold, else passes.
 * It accepts an offer when its W clears the acceptance threshold. Weights lambda come from the projected scores
 * S_k = money + R x current income, money derived from public history (`publicMoney`), blended with uniform weights.
 *
 * The bot sees only its `Observation`. It keeps no state between decisions apart from caches of pure functions of
 * the observation, so its decision on a request depends on that request alone. Browser-safe: no Node API.
 */
import { RULES } from "../rules/index.ts";
import { ALL_LOTS, SHOP_IDS, SHOP_TYPES, neighboursOf, type ShopId } from "../engine/board.ts";
import { MONEY_UNIT, lotTradable, moneyPaidBy } from "../engine/game.ts";
import type { Agent, AgentContext, AgentFactory } from "../engine/agent.ts";
import type {
  KeepRequest,
  LotTransfer,
  Observation,
  Offer,
  Placement,
  PlaceRequest,
  RespondRequest,
  TileTransfer,
  TradeRequest,
  Transfer,
} from "../engine/types.ts";
import {
  Rational,
  blockOf,
  chainOf,
  completionByYear,
  dealPrices,
  opportunityScore,
  optionValue,
  placementGain,
  positionOf,
  projectedScores,
  publicMoney,
  rankWeights,
  receiveValue,
  relativeValue,
  remainingOf,
  seatPlan,
  shopYearIncome,
  tileStep,
  uniformWeights,
  valuationParams,
  valueOffer,
  valueTable,
  type DealPrices,
  type Item,
  type OptionModel,
  type PlacementPlan,
  type Position,
  type ValuationParams,
  type ValueTable,
} from "../valuation/index.ts";
import { DEFAULT_POLICY_PARAMS, type PolicyParams } from "./params.ts";

const LAST_YEAR = RULES.endOfGame.afterYear;
const TRADABLE = new Set(RULES.tradeRules.tradable);
const MONEY_TRADABLE = TRADABLE.has("money");
const TILES_TRADABLE = TRADABLE.has("shop_tile_in_hand");
/** Deals whose exact delta V the bot computes on a trade turn, best pre-scores first. */
const EVALUATED_DEALS = 8;
/** Items of each side a swap is built from, per partner. */
const SWAP_ITEMS = 3;
/** Chains the bot considers per turn. */
const CHAINS = 3;

// ----------------------------------------------------------------------------- numbers

/** A float as a rational with `scale` steps per unit; for parameters and the option model, never for rules. */
function ratio(x: number, scale = 10_000): Rational {
  return Rational.fraction(Math.round(x * scale), scale);
}

const unit = BigInt(MONEY_UNIT);

/** Largest multiple of the smallest bill not above x. */
function floorBill(x: Rational): number {
  return Number(x.div(MONEY_UNIT).floor() * unit);
}

/** Smallest multiple of the smallest bill not below x. */
function ceilBill(x: Rational): number {
  return Number(x.div(MONEY_UNIT).ceil() * unit);
}

// ----------------------------------------------------------------------------- facts derived from the rules

/** Yearly income of a lone tile, by type index. */
const LONE_INCOME: readonly number[] = SHOP_TYPES.map((t) => shopYearIncome(1, t.size));

/** The smallest yearly gain of a tile that completes a shop: 10s for the smallest size (`o_hoan_tat`). */
const COMPLETION_STEP = Math.min(...SHOP_TYPES.map((t) => tileStep(t.size, t.size)));

const excessCache: number[] = [];

/**
 * What a group of n empty adjacent lots can earn a year beyond n lone tiles, when one type fills it: the mean over
 * the tiles of the game of I(n, s) - n I(1, s).
 */
function clusterExcess(n: number): number {
  let v = excessCache[n];
  if (v === undefined) {
    let total = 0;
    let copies = 0;
    for (const t of SHOP_TYPES) {
      total += t.copies * (shopYearIncome(n, t.size) - n * shopYearIncome(1, t.size));
      copies += t.copies;
    }
    v = total / copies;
    excessCache[n] = v;
  }
  return v;
}

const oddsCache = new Map<string, number>();

/**
 * Sum over the later years s of Pr[the seat's own draws up to s hold a tile of a type with `inBag` tiles in a bag of
 * `bag`]: an option on one tile of the type is worth delta times this (`tong_duoi`). Draws of years after `year`.
 */
function drawWeight(players: number, year: number, bag: number, inBag: number): number {
  const key = `${players}|${year}|${bag}|${inBag}`;
  let v = oddsCache.get(key);
  if (v === undefined) {
    v = optionValue(1, completionByYear({ bag, inBag, need: 1, players, year })).toNumber();
    oddsCache.set(key, v);
  }
  return v;
}

// ----------------------------------------------------------------------------- positions

function withOwners(pos: Position, lots: Iterable<number>, owner: number | null): Position {
  const next = pos.owner.slice();
  for (const lot of lots) next[lot] = owner;
  return Object.freeze({ ...pos, owner: next });
}

/** Key of everything the option model of a seat reads: its lots, the tiles on them and its hand. */
function seatKey(pos: Position, seat: number): string {
  let key = `${seat}|${(pos.hands[seat] ?? []).join(",")}|`;
  for (const lot of ALL_LOTS) if (pos.owner[lot] === seat) key += `${lot}:${pos.shopAt[lot] as number},`;
  return key;
}

function positionKey(obs: Observation, money: readonly number[]): string {
  let key = `${obs.year}|${obs.phase}|${money.join(",")}|`;
  for (const l of obs.lots) key += `${l.owner ?? "-"}${l.shop ?? ""},`;
  for (const h of obs.hands) key += `|${SHOP_IDS.map((id) => h[id] ?? 0).join(",")}`;
  return key;
}

// ----------------------------------------------------------------------------- deals

/** A lot or a tile changing hands; the non-money part of an offer. */
type ItemTransfer = LotTransfer | TileTransfer;

type DealKind = "sale" | "purchase" | "swap" | "chain";

interface Candidate {
  readonly kind: DealKind;
  /** The other party of a two-party deal; for a chain, the last buyer C. */
  readonly partner: number;
  /** For a chain, the holder B. */
  readonly holder?: number;
  readonly items: readonly ItemTransfer[];
  /** Rank before the exact valuation: the playbook score with its priorities. */
  readonly preScore: number;
  /** Multiplier of the exact W when ranking evaluated deals. */
  readonly bonus: number;
  /** W the bot avoids by buying what another seat would gain from, times the block aggression. */
  readonly blockBonus: Rational;
  /** For a sale with a second buyer: that buyer's ceiling, times the auction weight. */
  readonly auctionPrice: Rational | null;
}

function itemOf(t: ItemTransfer): Item {
  return t.kind === "lot" ? { kind: "lot", lot: t.lot } : { kind: "tile", shop: t.shop };
}

function itemTransfer(item: Item, from: number, to: number): ItemTransfer {
  return item.kind === "lot"
    ? { kind: "lot", lot: item.lot, from, to }
    : { kind: "tile", shop: item.shop, count: 1, from, to };
}

/** Key of a deal regardless of money, to count how often the bot proposed it this year. */
function dealKey(transfers: readonly Transfer[]): string {
  const parts: string[] = [];
  const parties = new Set<number>();
  for (const t of transfers) {
    parties.add(t.from);
    parties.add(t.to);
    if (t.kind === "lot") parts.push(`L${t.lot}:${t.from}>${t.to}`);
    else if (t.kind === "tile") parts.push(`T${t.shop}x${t.count}:${t.from}>${t.to}`);
  }
  return `${[...parties].sort((a, b) => a - b).join(",")}|${parts.sort().join(";")}`;
}

function money(from: number, to: number, amount: number): Transfer {
  return { kind: "money", amount, from, to };
}

// ----------------------------------------------------------------------------- the bot

interface View {
  readonly obs: Observation;
  readonly pos: Position;
  readonly R: number;
  readonly money: readonly number[];
  /** `weights[k][j]`: weight seat k puts on seat j. The bot's own row is its own; the others are its estimate. */
  readonly weights: readonly (readonly Rational[])[];
  readonly plans: readonly PlacementPlan[];
  /** Option value of every seat in this position. */
  readonly options: readonly number[];
  /** `odds[t]`: draw weight of type index t. */
  readonly odds: readonly number[];
  /** Years whose draws can still fill an empty lot. */
  readonly futureYears: number;
  /** Option value of `seat` in `after`, a position reached from this one by lot and tile transfers. */
  optionIn(after: Position, seat: number): number;
  /** Delta O for `valueOffer`, against this position. */
  readonly option: OptionModel;
  table(): ValueTable;
}

class PolicyBot implements Agent {
  private readonly me: number;
  private readonly params: PolicyParams;
  private readonly valuation: ValuationParams;
  private readonly views = new Map<string, View>();

  constructor(context: AgentContext, params: PolicyParams) {
    this.me = context.seat;
    this.params = params;
    this.valuation = valuationParams({ openingFraction: ratio(params.openingFraction) });
  }

  // --------------------------------------------------------------------------- shared valuation

  /** Draw weights of every type for draws after `year`. */
  private oddsOf(pos: Position, year: number): number[] {
    const bag = pos.bag.reduce((a, n) => a + n, 0);
    return pos.bag.map((inBag) => (inBag > 0 ? drawWeight(pos.players, year, bag, inBag) : 0));
  }

  /** Option of keeping `lot` empty for a tile drawn later: the best over types of delta x the draw weight. */
  private lotOption(pos: Position, seat: number, lot: number, odds: readonly number[]): number {
    const near = new Set<number>();
    for (const n of neighboursOf(lot)) if (pos.owner[n] === seat && (pos.shopAt[n] as number) >= 0) near.add(pos.shopAt[n] as number);
    let best = 0;
    odds.forEach((w, t) => {
      if (w <= 0) return;
      const delta = near.has(t) ? placementGain(pos, seat, lot, SHOP_IDS[t] as ShopId) : (LONE_INCOME[t] as number);
      if (delta * w > best) best = delta * w;
    });
    return best;
  }

  /**
   * Option value of a seat's position: every empty lot its best plan leaves unused is an option on a later tile,
   * and a group of such lots next to each other can grow into one shop worth more than lone tiles.
   */
  private optionOf(pos: Position, seat: number, plan: PlacementPlan, odds: readonly number[], futureYears: number): number {
    if (futureYears <= 0) return 0;
    const used = new Set(plan.placements.map((p) => p.lot));
    const empty = new Set<number>();
    for (const lot of ALL_LOTS) {
      if (pos.owner[lot] === seat && pos.shopAt[lot] === -1 && !used.has(lot)) empty.add(lot);
    }
    let lots = 0;
    for (const lot of empty) lots += this.lotOption(pos, seat, lot, odds);
    let cluster = 0;
    const seen = new Set<number>();
    for (const start of empty) {
      if (seen.has(start)) continue;
      let size = 0;
      const stack = [start];
      seen.add(start);
      while (stack.length > 0) {
        const lot = stack.pop() as number;
        size++;
        for (const n of neighboursOf(lot)) {
          if (empty.has(n) && !seen.has(n)) {
            seen.add(n);
            stack.push(n);
          }
        }
      }
      cluster += clusterExcess(size);
    }
    return this.params.optionWeight * lots + this.params.clusterWeight * futureYears * cluster;
  }

  /** Weights lambda seat k puts on the others: rank weights by projected score blended with uniform weights. */
  private weightsOf(scores: readonly number[], seat: number): Rational[] {
    const b = ratio(this.params.lambdaRank);
    const rank = rankWeights(scores, seat, undefined, this.valuation);
    const flat = uniformWeights(scores.length, seat);
    return flat.map((u, k) => Rational.ONE.sub(b).mul(u).add(b.mul(rank[k] as Rational)));
  }

  private viewOf(obs: Observation): View {
    const cash = publicMoney(obs);
    const key = positionKey(obs, cash);
    const hit = this.views.get(key);
    if (hit !== undefined) return hit;
    const pos = positionOf(obs);
    const keepPhase = obs.phase === "deal_building_cards";
    const odds = this.oddsOf(pos, keepPhase ? pos.year - 1 : pos.year);
    const futureYears = LAST_YEAR - pos.year + (keepPhase ? 1 : 0);
    const seats = Array.from({ length: pos.players }, (_, k) => k);
    const plans = seats.map((k) => seatPlan(pos, k, this.valuation));
    const options = seats.map((k) => this.optionOf(pos, k, plans[k] as PlacementPlan, odds, futureYears));
    const scores = projectedScores(obs, pos);
    const weights = seats.map((k) => this.weightsOf(scores, k));
    const afterCache = new Map<string, number>();
    const optionIn = (after: Position, seat: number): number => {
      const k = seatKey(after, seat);
      let o = afterCache.get(k);
      if (o === undefined) {
        o = this.optionOf(after, seat, seatPlan(after, seat, this.valuation), odds, futureYears);
        afterCache.set(k, o);
      }
      return o;
    };
    const option: OptionModel = (before, after, seat) => {
      const base = before === pos ? (options[seat] as number) : optionIn(before, seat);
      return ratio(optionIn(after, seat) - base, 1000);
    };
    let table: ValueTable | null = null;
    const view: View = {
      obs,
      pos,
      R: remainingOf(pos),
      money: cash,
      weights,
      plans,
      options,
      odds,
      futureYears,
      optionIn,
      option,
      table: () => (table ??= valueTable(pos, this.valuation)),
    };
    if (this.views.size >= 8) this.views.clear();
    this.views.set(key, view);
    return view;
  }

  /** Delta V of every seat for `offer`, delta O from the bot's option model. */
  private deltasOf(view: View, offer: Offer): readonly Rational[] {
    return valueOffer(view.pos, offer, { params: this.valuation, option: view.option }).deltas;
  }

  /** W of seat `seat` from `deltas`, with the weights the bot gives or estimates for it. */
  private wOf(view: View, deltas: readonly Rational[], seat: number): Rational {
    return relativeValue(deltas, seat, view.weights[seat] as Rational[]);
  }

  // --------------------------------------------------------------------------- keep

  keep(request: KeepRequest): readonly number[] {
    const obs = request.observation;
    const me = this.me;
    const pos = positionOf(obs);
    const odds = this.oddsOf(pos, pos.year - 1);
    const futureYears = LAST_YEAR - pos.year + 1;
    const R = remainingOf(pos);
    const dealt = [...request.dealt].sort((a, b) => a - b);
    let best: number[] = dealt.slice(0, request.keep);
    let bestValue = -Infinity;
    for (const subset of combinations(dealt, request.keep)) {
      const next = withOwners(pos, subset, me);
      const plan = seatPlan(next, me, this.valuation);
      const value = R * plan.income + this.optionOf(next, me, plan, odds, futureYears);
      if (value > bestValue) {
        bestValue = value;
        best = subset;
      }
    }
    return best;
  }

  // --------------------------------------------------------------------------- place

  place(request: PlaceRequest): readonly Placement[] {
    const obs = request.observation;
    const me = this.me;
    const pos = positionOf(obs);
    if (request.lastYear) return seatPlan(pos, me, this.valuation).placements;
    const odds = this.oddsOf(pos, pos.year);
    const R = remainingOf(pos);
    const held = new Set<number>();
    for (;;) {
      const current = withOwners(pos, held, null);
      const plan = seatPlan(current, me, this.valuation);
      let hold = -1;
      let slack = 0;
      for (const p of plan.placements) {
        const without = seatPlan(withOwners(current, [p.lot], null), me, this.valuation).income;
        const now = R * (plan.income - without);
        const wait = this.params.holdFactor * this.lotOption(pos, me, p.lot, odds);
        if (wait - now > slack) {
          slack = wait - now;
          hold = p.lot;
        }
      }
      if (hold < 0) return plan.placements;
      held.add(hold);
    }
  }

  // --------------------------------------------------------------------------- respond

  respond(request: RespondRequest): boolean {
    const obs = request.observation;
    if (moneyPaidBy(request.offer, this.me) > obs.money) return false;
    const view = this.viewOf(obs);
    return this.wOf(view, this.deltasOf(view, request.offer), this.me).gt(ratio(this.params.acceptThreshold));
  }

  // --------------------------------------------------------------------------- trade

  trade(request: TradeRequest): Offer | null {
    const obs = request.observation;
    const view = this.viewOf(obs);
    if (view.R <= 0) return null;
    const rejected = this.rejections(obs);
    const candidates = this.candidates(view, request.maxParties).filter(
      (c) => (rejected.get(this.keyOf(c)) ?? 0) < this.params.maxAttempts,
    );
    candidates.sort((x, y) => y.preScore - x.preScore);
    let best: { offer: Offer; score: number } | null = null;
    for (const c of candidates.slice(0, EVALUATED_DEALS)) {
      const attempts = rejected.get(this.keyOf(c)) ?? 0;
      const priced = c.kind === "chain" ? this.priceChain(view, c, attempts) : this.priceDeal(view, c, attempts);
      if (priced !== null && (best === null || priced.score > best.score)) best = priced;
    }
    return best?.offer ?? null;
  }

  /** Key of the offers a candidate becomes; a chain names the bot as a party, as its money transfers do. */
  private keyOf(c: Candidate): string {
    const transfers: Transfer[] = [...c.items];
    if (c.kind === "chain") transfers.push(money(this.me, c.holder as number, MONEY_UNIT));
    return dealKey(transfers);
  }

  /** How many times the bot proposed each deal this year and was turned down. */
  private rejections(obs: Observation): Map<string, number> {
    const out = new Map<string, number>();
    for (const t of obs.trades) {
      if (t.year !== obs.year || t.proposer !== this.me || t.accepted) continue;
      const key = dealKey(t.transfers);
      out.set(key, (out.get(key) ?? 0) + 1);
    }
    return out;
  }

  /** Concession progress after `attempts` rejections: 0 at the opening, 1 at the fair price, 2 at the own limit. */
  private progress(attempts: number, year: number): number {
    const p = this.params;
    const t = Math.min(p.concessionCap, p.concessionRate * attempts) + (year === LAST_YEAR ? p.lastYearUrgency : 0);
    return Math.min(2, t);
  }

  /** Gain of `seat` receiving the item held by `holder`, from the value table where it has it. */
  private gainOf(view: View, item: Item, values: readonly number[], holders: readonly number[], seat: number): number {
    if (!holders.includes(seat)) return values[seat] as number;
    return receiveValue(view.pos, item, seat, this.valuation);
  }

  /** Option value an empty lot adds for `seat` when it would sit unused (approximation for ranking only). */
  private lotOptionFor(view: View, lot: number, seat: number, usedByPlan: boolean): number {
    if (view.futureYears <= 0 || usedByPlan) return 0;
    return this.params.optionWeight * this.lotOption(view.pos, seat, lot, view.odds);
  }

  private candidates(view: View, maxParties: number): Candidate[] {
    const me = this.me;
    const { pos, R } = view;
    const players = pos.players;
    const table = view.table();
    const lambdaMe = view.weights[me] as Rational[];
    const out: Candidate[] = [];

    interface Entry {
      readonly item: Item;
      readonly holder: number;
      /** Yearly value to the holder (what it loses) and to every other seat (what it gains). */
      readonly yearlyLoss: number;
      readonly yearlyGains: readonly number[];
      /** Over the rest of the game, option included: what the holder loses and every other seat gains. */
      readonly loss: number;
      readonly gains: readonly number[];
    }
    const entries: Entry[] = [];
    const touches = (lot: number, seat: number) => neighboursOf(lot).some((n) => pos.owner[n] === seat);
    for (const l of table.lots) {
      const empty = pos.shopAt[l.lot] === -1;
      if (!lotTradable(!empty)) continue;
      const o = l.owner;
      // Option terms: exact where the lot touches the seat's other lots (a cluster grows or splits), else the
      // option of a lone empty lot that the seat's plan leaves unused.
      let optionLoss = 0;
      if (view.futureYears > 0) {
        if (touches(l.lot, o)) optionLoss = (view.options[o] as number) - view.optionIn(withOwners(pos, [l.lot], null), o);
        else if (empty) optionLoss = this.lotOptionFor(view, l.lot, o, (view.plans[o] as PlacementPlan).placements.some((p) => p.lot === l.lot));
      }
      const gains = l.values.map((v, k) => {
        if (k === o) return 0;
        let optionGain = 0;
        if (view.futureYears > 0) {
          if (touches(l.lot, k)) optionGain = view.optionIn(withOwners(pos, [l.lot], k), k) - (view.options[k] as number);
          else if (empty) optionGain = this.lotOptionFor(view, l.lot, k, v > 0);
        }
        return R * v + optionGain;
      });
      entries.push({
        item: { kind: "lot", lot: l.lot },
        holder: o,
        yearlyLoss: l.values[o] as number,
        yearlyGains: l.values.map((v, k) => (k === o ? 0 : v)),
        loss: R * (l.values[o] as number) + optionLoss,
        gains,
      });
    }
    if (TILES_TRADABLE) {
      for (const t of table.tiles) {
        const item: Item = { kind: "tile", shop: t.shop };
        for (const holder of t.holders) {
          const yearlyGains = t.values.map((_, k) => (k === holder ? 0 : this.gainOf(view, item, t.values, t.holders, k)));
          entries.push({
            item,
            holder,
            yearlyLoss: t.values[holder] as number,
            yearlyGains,
            loss: R * (t.values[holder] as number),
            gains: yearlyGains.map((g) => R * g),
          });
        }
      }
    }

    const completes = (yearly: number) => yearly >= COMPLETION_STEP;
    const bonusFor = (yearly: number) => 1 + (completes(yearly) ? this.params.completionBonus : 0);

    // Sales and purchases.
    for (const e of entries) {
      if (e.holder === me) {
        const buyers = e.gains
          .map((g, k) => ({ k, g }))
          .filter(({ k, g }) => k !== me && g > e.loss)
          .sort((x, y) => y.g - x.g || x.k - y.k);
        buyers.forEach(({ k, g }, rank) => {
          const G = g - e.loss;
          let auctionPrice: Rational | null = null;
          // Two seats want the item: the best buyer must beat what the second would pay.
          const second = rank === 0 ? buyers[1] : undefined;
          if (second !== undefined && this.params.auctionWeight > 0) {
            const ceiling = dealPrices({
              a: ratio(second.g, 1000),
              l: ratio(e.loss, 1000),
              lambdaBuyer: view.weights[second.k]?.[me] as Rational,
              lambdaSeller: lambdaMe[second.k] as Rational,
              openingFraction: this.valuation.openingFraction,
            }).ceiling;
            auctionPrice = ceiling.mul(ratio(this.params.auctionWeight));
          }
          const bonus = bonusFor(e.yearlyGains[k] as number);
          out.push({
            kind: "sale",
            partner: k,
            items: [itemTransfer(e.item, me, k)],
            preScore: opportunityScore(ratio(G, 1000), lambdaMe[k] as Rational).toNumber() * bonus,
            bonus,
            blockBonus: Rational.ZERO,
            auctionPrice,
          });
        });
      } else {
        const a = e.gains[me] as number;
        if (a <= e.loss) continue;
        // Another seat that would gain more than the holder loses: buying first blocks its deal.
        let blockBonus = Rational.ZERO;
        if (this.params.blockAggression > 0) {
          let rival = -1;
          e.gains.forEach((g, k) => {
            if (k !== me && k !== e.holder && g > e.loss && (rival < 0 || g > (e.gains[rival] as number))) rival = k;
          });
          if (rival >= 0) {
            const terms = blockOf(pos, e.item, e.holder, rival, me, lambdaMe[rival] as Rational, this.valuation);
            if (terms.lossIfIgnored.sign() > 0) blockBonus = terms.lossIfIgnored.mul(ratio(this.params.blockAggression));
          }
        }
        const bonus = bonusFor(e.yearlyGains[me] as number);
        const G = a - e.loss;
        out.push({
          kind: "purchase",
          partner: e.holder,
          items: [itemTransfer(e.item, e.holder, me)],
          preScore: (opportunityScore(ratio(G, 1000), lambdaMe[e.holder] as Rational).toNumber() + blockBonus.toNumber()) * bonus,
          bonus,
          blockBonus,
          auctionPrice: null,
        });
      }
    }

    // Swaps: one item each way, both receivers gaining; priority when both complete or join a shop.
    for (let k = 0; k < players; k++) {
      if (k === me) continue;
      const mine = entries
        .filter((e) => e.holder === me && (e.gains[k] as number) > 0)
        .sort((x, y) => (y.gains[k] as number) - y.loss - ((x.gains[k] as number) - x.loss))
        .slice(0, SWAP_ITEMS);
      const theirs = entries
        .filter((e) => e.holder === k && (e.gains[me] as number) > 0)
        .sort((x, y) => (y.gains[me] as number) - y.loss - ((x.gains[me] as number) - x.loss))
        .slice(0, SWAP_ITEMS);
      for (const x of mine) {
        for (const y of theirs) {
          if (x.item.kind === "tile" && y.item.kind === "tile" && x.item.shop === y.item.shop) continue;
          const G = (x.gains[k] as number) - x.loss + (y.gains[me] as number) - y.loss;
          if (G <= 0) continue;
          const both = completes(x.yearlyGains[k] as number) && completes(y.yearlyGains[me] as number);
          const bonus = 1 + (both ? this.params.swapBonus : 0);
          out.push({
            kind: "swap",
            partner: k,
            items: [itemTransfer(x.item, me, k), itemTransfer(y.item, k, me)],
            preScore: opportunityScore(ratio(G, 1000), lambdaMe[k] as Rational).toNumber() * bonus,
            bonus,
            blockBonus: Rational.ZERO,
            auctionPrice: null,
          });
        }
      }
    }

    // Chains B -> bot -> C as one three-party trade: the item goes from B to C, the bot keeps the margin.
    if (maxParties >= 3 && MONEY_TRADABLE && this.params.chainWeight > 0) {
      const chains = entries
        .filter((e) => e.holder !== me)
        .map((e) => {
          let c = -1;
          e.gains.forEach((g, k) => {
            if (k !== me && k !== e.holder && (c < 0 || g > (e.gains[c] as number))) c = k;
          });
          return { e, c, G: c < 0 ? 0 : (e.gains[c] as number) - e.loss };
        })
        .filter((x) => x.c >= 0 && x.G > 0)
        .sort((x, y) => y.G - x.G)
        .slice(0, CHAINS);
      for (const { e, c, G } of chains) {
        const lam = this.chainLambda(view, e.holder, c);
        out.push({
          kind: "chain",
          partner: c,
          holder: e.holder,
          items: [itemTransfer(e.item, e.holder, c)],
          preScore: this.params.chainWeight * Rational.ONE.sub(lam.mul(2)).mul(ratio(G, 1000)).toNumber() / 3,
          bonus: this.params.chainWeight,
          blockBonus: Rational.ZERO,
          auctionPrice: null,
        });
      }
    }
    return out.filter((c) => c.preScore > 0);
  }

  /** One lambda for a chain between `holder` and `last`: the mean weight each puts on the other two. */
  private chainLambda(view: View, holder: number, last: number): Rational {
    const w = view.weights;
    const me = this.me;
    return Rational.sum([
      w[holder]?.[last] as Rational,
      w[holder]?.[me] as Rational,
      w[last]?.[holder] as Rational,
      w[last]?.[me] as Rational,
    ]).div(4);
  }

  /**
   * Prices a two-party deal: the exact delta V of its lots and tiles, then cash c from the bot to the partner
   * (negative when the partner pays) inside the zone of `dealPrices`, with a the bot's delta V and l minus the
   * partner's. A sale is c = -p and a purchase c = p, so the zone is the playbook's floor and ceiling by role.
   */
  private priceDeal(view: View, c: Candidate, attempts: number): { offer: Offer; score: number } | null {
    const me = this.me;
    const k = c.partner;
    const base = this.deltasOf(view, { transfers: c.items });
    const a = base[me] as Rational;
    const l = (base[k] as Rational).neg();
    if (a.sub(l).sign() <= 0) return null;
    const terms = {
      a,
      l,
      lambdaBuyer: view.weights[me]?.[k] as Rational,
      lambdaSeller: view.weights[k]?.[me] as Rational,
      openingFraction: this.valuation.openingFraction,
    };
    const prices: DealPrices = dealPrices(terms);
    const limit = c.blockBonus.sign() > 0 ? dealPrices({ ...terms, a: a.add(c.blockBonus) }).ceiling : prices.ceiling;
    const t = this.progress(attempts, view.obs.year);
    const open = prices.openingAsBuyer;
    let target = t <= 1 ? open.add(prices.fair.sub(open).mul(ratio(t))) : prices.fair.add(limit.sub(prices.fair).mul(ratio(t - 1)));
    if (c.auctionPrice !== null) target = Rational.min(target, c.auctionPrice.neg());
    const cash = this.pickCash(target, prices.floor, limit, view.obs.money, view.money[k] as number);
    if (cash === null) return null;
    const transfers: Transfer[] = [...c.items];
    if (cash > 0) transfers.push(money(me, k, cash));
    else if (cash < 0) transfers.push(money(k, me, -cash));
    const offer: Offer = { transfers };
    const deltas = this.deltasOf(view, offer);
    const w = this.wOf(view, deltas, me).add(c.blockBonus);
    if (!w.gt(ratio(this.params.proposeThreshold))) return null;
    if (this.wOf(view, deltas, k).sign() <= 0) return null;
    return { offer, score: w.toNumber() * c.bonus };
  }

  /**
   * The bill amount nearest `target` that the partner gains from (above `partnerLimit`) and the bot gains from
   * (below `ownLimit`), that the payer can pay, and that the rules allow; null when none is.
   */
  private pickCash(target: Rational, partnerLimit: Rational, ownLimit: Rational, ownMoney: number, partnerMoney: number): number | null {
    const lo = floorBill(target);
    const options = [lo, lo + MONEY_UNIT, lo - MONEY_UNIT, lo + 2 * MONEY_UNIT];
    for (const raw of options) {
      const cash = Math.min(raw, floorBill(Rational.of(ownMoney)));
      const capped = Math.max(cash, -floorBill(Rational.of(partnerMoney)));
      if (!MONEY_TRADABLE && capped !== 0) continue;
      if (partnerLimit.lt(capped) && ownLimit.gt(capped)) return capped;
    }
    return null;
  }

  /** Prices a chain: the bot pays the holder p1 and the last buyer pays the bot p2, inside the chain's zone. */
  private priceChain(view: View, c: Candidate, attempts: number): { offer: Offer; score: number } | null {
    const me = this.me;
    const holder = c.holder as number;
    const last = c.partner;
    const transfer = c.items[0] as ItemTransfer;
    const terms = chainOf(view.pos, itemOf(transfer), holder, me, last, this.chainLambda(view, holder, last), this.valuation);
    if (!terms.feasible) return null;
    const mid = terms.p1MinIfBKnows.add(terms.p2Max).div(2);
    const share = ratio(Math.min(1, this.params.openingFraction + (this.progress(attempts, view.obs.year) * (1 - this.params.openingFraction)) / 2));
    const p1 = ceilBill(terms.p1MinIfBKnows.add(mid.sub(terms.p1MinIfBKnows).mul(share)));
    const p2 = floorBill(terms.p2Max.sub(terms.p2Max.sub(mid).mul(share)));
    if (p1 <= 0 || p2 <= 0 || p2 <= p1 || p1 > view.obs.money || p2 > (view.money[last] as number)) return null;
    const offer: Offer = { transfers: [transfer, money(me, holder, p1), money(last, me, p2)] };
    const deltas = this.deltasOf(view, offer);
    const w = this.wOf(view, deltas, me);
    if (!w.gt(ratio(this.params.proposeThreshold))) return null;
    if (this.wOf(view, deltas, holder).sign() <= 0 || this.wOf(view, deltas, last).sign() <= 0) return null;
    return { offer, score: w.toNumber() * c.bonus };
  }
}

/** Every subset of `items` of size `k`, in lexicographic order of positions. */
function combinations<T>(items: readonly T[], k: number): T[][] {
  const out: T[][] = [];
  const pick: T[] = [];
  const visit = (start: number) => {
    if (pick.length === k) {
      out.push(pick.slice());
      return;
    }
    for (let i = start; i <= items.length - (k - pick.length); i++) {
      pick.push(items[i] as T);
      visit(i + 1);
      pick.pop();
    }
  };
  visit(0);
  return out;
}

/** The factory of a policy bot with `params`. */
export function policyBot(params: PolicyParams = DEFAULT_POLICY_PARAMS): AgentFactory {
  return (context: AgentContext) => new PolicyBot(context, params);
}
