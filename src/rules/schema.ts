/**
 * Checked loading of the rules spec and the golden cases.
 *
 * rules/rules.json and rules/golden-cases.json are byte copies of chinatown-harness/spec/ (see
 * scripts/sync-rules.ts). The parsers below accept the exact JSON shape of spec_version 1 and reject anything
 * else, including unknown keys, with a message that names the offending path. A change in the harness spec
 * therefore stops the lab at load time instead of drifting silently into the engine.
 *
 * No rule value lives in this file. The checks are structural: every player count has one Table 1 row per
 * year, every shop size has an income entry, lots are numbered 1..N without gaps. The values come from the spec.
 */
import { z } from "zod";
import { vi } from "zod/locales";

/** Phase ids the lab knows how to run. The spec decides which of them a year has, and in which order. */
export const PHASES = [
  "deal_building_cards",
  "draw_shop_tiles",
  "trade",
  "place_shop_tiles",
  "earn_income",
  "advance_year",
] as const;
export type Phase = (typeof PHASES)[number];

/** Kinds of item the lab knows how to move in a trade. The spec decides which of them are tradable. */
export const TRADABLES = ["building_lot_empty", "building_lot_with_shop", "shop_tile_in_hand", "money"] as const;
export type Tradable = (typeof TRADABLES)[number];

export type DeepReadonly<T> = T extends readonly (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

export interface ShopType {
  readonly id: string;
  readonly name: string;
  /** Number of tiles that make a complete shop. */
  readonly size: number;
  /** Number of tiles of this type in the game. */
  readonly copies: number;
}

/** One row of Table 1: what each player gets in one year. */
export interface DealRow {
  /** Building cards dealt to each player. */
  readonly received: number;
  /** Building cards each player keeps; the rest go back to the deck. */
  readonly kept: number;
  /** Shop tiles each player draws. */
  readonly tiles: number;
}

export interface District {
  readonly id: number;
  /** Rows of the district as printed on the board; 0 is a house, any other number is that building lot. */
  readonly grid: readonly (readonly number[])[];
}

/** The rules spec as the lab uses it: the fields of rules.json, camelCased, with numeric keys as numbers. */
export interface Rules {
  readonly specVersion: 1;
  readonly game: string;
  readonly edition: string;
  readonly sources: readonly { readonly what: string; readonly url: string }[];
  readonly units: { readonly money: string };
  readonly players: { readonly min: number; readonly max: number };
  readonly years: { readonly count: number; readonly labels: readonly number[] };
  readonly phases: readonly Phase[];
  readonly startingMoney: number;
  readonly moneyDenominations: readonly number[];
  readonly markersPerPlayer: number;
  readonly shopTypes: readonly ShopType[];
  /** Table 1 by player count; index 0 of each list is the first year. Has every count from players.min to max. */
  readonly dealTable: Readonly<Record<number, readonly DealRow[]>>;
  readonly dealTableNote: string | undefined;
  /** Table 2. `incomplete[k]` pays a shop of k tiles below its size, `complete[s]` a complete shop of size s. */
  readonly income: {
    readonly incomplete: Readonly<Record<number, number>>;
    readonly complete: Readonly<Record<number, number>>;
  };
  readonly businessRules: {
    readonly adjacency: string;
    readonly sameOwnerSameType: string;
    readonly oversize: string;
    readonly placedTilesNeverMove: boolean;
    readonly ownershipOfBuiltShopCanBeTraded: boolean;
  };
  readonly tradeRules: {
    readonly simultaneous: boolean;
    readonly tradable: readonly Tradable[];
    readonly multiParty: boolean;
    readonly binding: string;
    readonly moneyIsSecret: boolean;
    readonly tilesRevealedAfterDraw: boolean;
  };
  readonly endOfGame: {
    readonly afterYear: number;
    readonly unplacedTilesValue: number;
    readonly emptyLotsValue: number;
    readonly winner: string;
    readonly tieBreak: string;
  };
  readonly board: {
    readonly note: string;
    readonly verifiedAgainstPhysicalBoard: boolean;
    readonly districts: readonly District[];
  };
}

/** Thrown when a spec file does not have the shape the lab expects. `issues` holds one line per problem. */
export class SpecError extends Error {
  readonly source: string;
  readonly issues: readonly string[];

  constructor(source: string, issues: readonly string[]) {
    super(`${source} không hợp lệ:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "SpecError";
    this.source = source;
    this.issues = issues;
  }
}

// ----------------------------------------------------------------------------- building blocks

const nonNegInt = z.number().int().nonnegative();
const posInt = z.number().int().positive();
/** Object key that spells a non-negative integer without leading zeros, such as "0", "3" or "12". */
const intKey = z.string().regex(/^(0|[1-9]\d*)$/, "khoá phải là số nguyên không âm viết bằng chữ số");
/** Exact rational written as a string: "7", "-40", "280/3". */
const rational = z.string().regex(/^-?\d+(\/[1-9]\d*)?$/, 'cần số hữu tỉ dạng chuỗi như "120" hoặc "280/3"');
/** Decimal written as a string: "1", "0.7". */
const decimal = z.string().regex(/^\d+(\.\d+)?$/, 'cần số thập phân dạng chuỗi như "0.7"');
/** Lean theorems that prove a group of golden cases, or null when the group is only checked numerically. */
const leanRefs = z.array(z.string().min(1)).min(1).nullable();

function duplicates<T>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  const dup = new Set<T>();
  for (const v of values) {
    if (seen.has(v)) dup.add(v);
    seen.add(v);
  }
  return [...dup];
}

function intRange(from: number, to: number): number[] {
  const out: number[] = [];
  for (let k = from; k <= to; k++) out.push(k);
  return out;
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(gốc)";
  let out = "";
  for (const part of path) {
    if (typeof part === "number") out += `[${part}]`;
    else out += out === "" ? String(part) : `.${String(part)}`;
  }
  return out;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const errorMap = vi().localeError;

function parseWith<S extends z.ZodType>(schema: S, raw: unknown, source: string): z.output<S> {
  const result = schema.safeParse(raw, { error: errorMap });
  if (!result.success) {
    throw new SpecError(
      source,
      result.error.issues.map((issue) => `${formatPath(issue.path)}: ${issue.message}`),
    );
  }
  return deepFreeze(result.data);
}

// ----------------------------------------------------------------------------- rules.json

const shopTypeSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/, "id phải là chữ thường, số và dấu gạch dưới"),
  name: z.string().min(1),
  size: posInt,
  copies: posInt,
});

const dealRowSchema = z.strictObject({ received: nonNegInt, kept: nonNegInt, tiles: nonNegInt });

const districtSchema = z.strictObject({
  id: posInt,
  grid: z.array(z.array(nonNegInt).min(1)).min(1),
});

const rawRulesSchema = z
  .strictObject({
    spec_version: z.literal(1),
    game: z.string().min(1),
    edition: z.string(),
    sources: z.array(z.strictObject({ what: z.string(), url: z.url() })),
    units: z.strictObject({ money: z.string() }),
    players: z.strictObject({ min: posInt, max: posInt }),
    years: z.strictObject({ count: posInt, labels: z.array(z.number().int()) }),
    phases: z.array(z.enum(PHASES)).min(1),
    starting_money: nonNegInt,
    money_denominations: z.array(posInt).min(1),
    markers_per_player: posInt,
    shop_types: z.array(shopTypeSchema).min(1),
    // Player counts ("3", "4", ...) map to one row per year; "note" is the only other key.
    deal_table: z.object({ note: z.string().optional() }).catchall(z.array(dealRowSchema)),
    income: z.strictObject({
      incomplete: z.record(intKey, nonNegInt),
      complete: z.record(intKey, nonNegInt),
    }),
    business_rules: z.strictObject({
      adjacency: z.string(),
      same_owner_same_type: z.string(),
      oversize: z.string(),
      placed_tiles_never_move: z.boolean(),
      ownership_of_built_shop_can_be_traded: z.boolean(),
    }),
    trade_rules: z.strictObject({
      simultaneous: z.boolean(),
      tradable: z.array(z.enum(TRADABLES)).min(1),
      multi_party: z.boolean(),
      binding: z.string(),
      money_is_secret: z.boolean(),
      tiles_revealed_after_draw: z.boolean(),
    }),
    end_of_game: z.strictObject({
      after_year: posInt,
      unplaced_tiles_value: nonNegInt,
      empty_lots_value: nonNegInt,
      winner: z.string(),
      tie_break: z.string(),
    }),
    board: z.strictObject({
      note: z.string(),
      verified_against_physical_board: z.boolean(),
      districts: z.array(districtSchema).min(1),
    }),
  })
  .superRefine((r, ctx) => {
    const issue = (path: PropertyKey[], message: string) => ctx.addIssue({ code: "custom", path, message });

    if (r.players.min > r.players.max) {
      issue(["players"], `min ${r.players.min} lớn hơn max ${r.players.max}`);
    }
    if (r.years.labels.length !== r.years.count) {
      issue(["years", "labels"], `có ${r.years.labels.length} nhãn năm nhưng years.count là ${r.years.count}`);
    }
    if (r.end_of_game.after_year > r.years.count) {
      issue(["end_of_game", "after_year"], `năm ${r.end_of_game.after_year} vượt years.count ${r.years.count}`);
    }
    for (const dup of duplicates(r.phases)) issue(["phases"], `pha "${dup}" lặp lại`);
    for (const dup of duplicates(r.trade_rules.tradable)) issue(["trade_rules", "tradable"], `"${dup}" lặp lại`);
    for (const dup of duplicates(r.shop_types.map((t) => t.id))) issue(["shop_types"], `id "${dup}" lặp lại`);
    for (const dup of duplicates(r.shop_types.map((t) => t.name))) issue(["shop_types"], `tên "${dup}" lặp lại`);

    // Table 1: one entry per player count from min to max, one row per year, never keep more than dealt.
    const { note: _note, ...byPlayers } = r.deal_table;
    const counts: number[] = [];
    for (const [key, rows] of Object.entries(byPlayers)) {
      if (!/^[1-9]\d*$/.test(key)) {
        issue(["deal_table", key], "khoá phải là số người chơi (số nguyên dương) hoặc note");
        continue;
      }
      counts.push(Number(key));
      if (rows.length !== r.years.count) {
        issue(["deal_table", key], `có ${rows.length} dòng nhưng years.count là ${r.years.count}`);
      }
      rows.forEach((row, i) => {
        if (row.kept > row.received) {
          issue(["deal_table", key, i], `giữ ${row.kept} thẻ lô nhưng chỉ nhận ${row.received}`);
        }
      });
    }
    for (const n of intRange(r.players.min, r.players.max)) {
      if (!counts.includes(n)) issue(["deal_table"], `thiếu Bảng 1 cho ${n} người`);
    }
    for (const n of counts) {
      if (n < r.players.min || n > r.players.max) {
        issue(["deal_table", String(n)], `${n} người nằm ngoài players ${r.players.min} tới ${r.players.max}`);
      }
    }

    // Table 2: an incomplete payout for every count below the largest size, a complete payout for every size.
    const sizes = [...new Set(r.shop_types.map((t) => t.size))].sort((a, b) => a - b);
    const largest = sizes[sizes.length - 1] ?? 0;
    for (const k of intRange(1, largest - 1)) {
      if (!(String(k) in r.income.incomplete)) issue(["income", "incomplete"], `thiếu thu nhập cho tiệm ${k} ô`);
    }
    for (const s of sizes) {
      if (!(String(s) in r.income.complete)) issue(["income", "complete"], `thiếu thu nhập cho tiệm đủ cỡ ${s}`);
    }

    // Board: distinct districts, every lot printed once, lots numbered 1..N without gaps.
    for (const dup of duplicates(r.board.districts.map((d) => d.id))) {
      issue(["board", "districts"], `khu ${dup} lặp lại`);
    }
    const lots = r.board.districts.flatMap((d) => d.grid.flat().filter((v) => v !== 0));
    for (const dup of duplicates(lots)) issue(["board", "districts"], `lô ${dup} xuất hiện hơn một lần`);
    const lotSet = new Set(lots);
    const gaps = intRange(1, lotSet.size).filter((v) => !lotSet.has(v));
    if (gaps.length > 0) {
      issue(["board", "districts"], `lô không liên tục từ 1 tới ${lotSet.size}: thiếu ${gaps.join(", ")}`);
    }
  });

type RawRules = z.output<typeof rawRulesSchema>;

function toRules(r: RawRules): Rules {
  const { note, ...byPlayers } = r.deal_table;
  const dealTable: Record<number, readonly DealRow[]> = {};
  for (const [key, rows] of Object.entries(byPlayers)) dealTable[Number(key)] = rows;
  const numericKeys = (record: Record<string, number>): Record<number, number> =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [Number(k), v]));
  return {
    specVersion: r.spec_version,
    game: r.game,
    edition: r.edition,
    sources: r.sources,
    units: r.units,
    players: r.players,
    years: r.years,
    phases: r.phases,
    startingMoney: r.starting_money,
    moneyDenominations: r.money_denominations,
    markersPerPlayer: r.markers_per_player,
    shopTypes: r.shop_types,
    dealTable,
    dealTableNote: note,
    income: { incomplete: numericKeys(r.income.incomplete), complete: numericKeys(r.income.complete) },
    businessRules: {
      adjacency: r.business_rules.adjacency,
      sameOwnerSameType: r.business_rules.same_owner_same_type,
      oversize: r.business_rules.oversize,
      placedTilesNeverMove: r.business_rules.placed_tiles_never_move,
      ownershipOfBuiltShopCanBeTraded: r.business_rules.ownership_of_built_shop_can_be_traded,
    },
    tradeRules: {
      simultaneous: r.trade_rules.simultaneous,
      tradable: r.trade_rules.tradable,
      multiParty: r.trade_rules.multi_party,
      binding: r.trade_rules.binding,
      moneyIsSecret: r.trade_rules.money_is_secret,
      tilesRevealedAfterDraw: r.trade_rules.tiles_revealed_after_draw,
    },
    endOfGame: {
      afterYear: r.end_of_game.after_year,
      unplacedTilesValue: r.end_of_game.unplaced_tiles_value,
      emptyLotsValue: r.end_of_game.empty_lots_value,
      winner: r.end_of_game.winner,
      tieBreak: r.end_of_game.tie_break,
    },
    board: {
      note: r.board.note,
      verifiedAgainstPhysicalBoard: r.board.verified_against_physical_board,
      districts: r.board.districts,
    },
  };
}

/**
 * Validates parsed rules.json content and returns it as a deeply frozen `Rules`.
 * Throws `SpecError` listing every problem found; `source` names the file in that message.
 */
export function parseRules(raw: unknown, source = "rules/rules.json"): Rules {
  return deepFreeze(toRules(parseWith(rawRulesSchema, raw, source)));
}

// ----------------------------------------------------------------------------- golden-cases.json

const goldenSchema = z.strictObject({
  spec_version: z.literal(1),
  note: z.string(),
  income: z.strictObject({
    lean: leanRefs,
    formula: z.string(),
    /** `by_size[s][n]` is the income of n same-owner adjacent tiles of a size-s type, n from 0 to s + 3. */
    by_size: z.record(intKey, z.array(nonNegInt).min(1)),
    by_size_note: z.string(),
  }),
  marginal: z.strictObject({
    lean: leanRefs,
    /** `by_size[s][k - 1]` is the income gained by the k-th tile of a size-s shop. */
    by_size: z.record(intKey, z.array(z.number().int()).min(1)),
  }),
  rulebook_examples: z.strictObject({
    lean: leanRefs,
    cases: z.array(
      z.union([
        z.strictObject({ what: z.string(), n: posInt, s: posInt, income: nonNegInt }),
        z.strictObject({ what: z.string(), merge: z.array(posInt).min(2), s: posInt, gain: z.number().int() }),
      ]),
    ),
  }),
  game_totals: z.strictObject({
    lean: leanRefs,
    total_tiles: posInt,
    lots_kept: z.record(intKey, nonNegInt),
    tiles_drawn: z.record(intKey, nonNegInt),
  }),
  price_zone: z.strictObject({
    lean: leanRefs,
    formula: z.string(),
    cases: z.array(
      z.strictObject({
        A: z.number().int(),
        B: z.number().int(),
        lambda: rational,
        p_min: rational,
        p_max: rational,
        p_star: rational,
        width: rational,
      }),
    ),
  }),
  draw_probability: z.strictObject({
    lean: leanRefs,
    cases: z.array(
      z.strictObject({
        K: posInt,
        m: nonNegInt,
        D: nonNegInt,
        p_none: rational,
        p_at_least_one: rational,
        p_exact: z.array(rational).min(1),
      }),
    ),
  }),
  option_value: z.strictObject({
    lean: leanRefs,
    cases: z.array(
      z.union([
        z.strictObject({
          what: z.string(),
          delta: z.number().int(),
          p_by_year: z.record(intKey, rational),
          value: rational,
        }),
        z.strictObject({ what: z.string(), value: rational }),
      ]),
    ),
  }),
  board: z.strictObject({
    lean: leanRefs,
    lots_per_district: z.array(posInt).min(1),
    adjacent_pairs: nonNegInt,
    degree_counts: z.record(intKey, nonNegInt),
    lots_with_four_neighbours: z.array(posInt),
  }),
  chain_trade: z.strictObject({
    lean: leanRefs,
    status: z.string(),
    setup: z.string(),
    cases: z.array(
      z.strictObject({
        b: z.number().int(),
        c: z.number().int(),
        u: z.number().int(),
        lambda: rational,
        p1_min_if_B_knows: rational,
        p1_min_if_B_thinks_u: rational,
        p2_max: rational,
        margin_needed: rational,
        holdup_p2: rational,
        p1_max_sequential: z.record(decimal, rational),
      }),
    ),
    coalition: z.string(),
  }),
  playbook: z.strictObject({
    lean: leanRefs,
    status: z.string(),
    cases: z.array(
      z.union([
        z.strictObject({
          what: z.string(),
          a: z.number().int(),
          l: z.number().int(),
          lambda_buyer: rational,
          lambda_seller: rational,
          ceiling: rational,
          floor: rational,
          fair: rational,
          opening: rational,
        }),
        z.strictObject({
          what: z.string(),
          a: z.number().int(),
          l: z.number().int(),
          lambda_seller: rational,
          floor: rational,
        }),
        z.strictObject({
          what: z.string(),
          dV_you: z.number().int(),
          dV_partner: z.number().int(),
          cash_to_partner: rational,
          score: rational,
        }),
        z.strictObject({
          what: z.string(),
          a: z.number().int(),
          c: z.number().int(),
          l: z.number().int(),
          lambda: rational,
          block_ceiling: rational,
          buyer_must_pay_at_least: rational,
          your_loss_if_ignored: rational,
        }),
      ]),
    ),
  }),
});

/**
 * Golden cases in the exact shape of golden-cases.json. Numeric keys stay strings ("3", "0.7") and rationals
 * stay exact strings ("280/3"); the valuation module turns them into numbers.
 */
export type GoldenCases = DeepReadonly<z.output<typeof goldenSchema>>;

/**
 * Validates parsed golden-cases.json content and returns it deeply frozen.
 * Throws `SpecError` listing every problem found; `source` names the file in that message.
 */
export function parseGoldenCases(raw: unknown, source = "rules/golden-cases.json"): GoldenCases {
  return parseWith(goldenSchema, raw, source);
}
