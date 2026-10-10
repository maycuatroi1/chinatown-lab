import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GOLDEN_CASES, parseGoldenCases } from "../src/rules/golden.ts";
import { RULES, SpecError, parseRules } from "../src/rules/index.ts";

// Fresh, mutable copies of the committed spec files, for building invalid variants.
type Json = any;
const rawRules = (): Json => JSON.parse(readFileSync(new URL("../rules/rules.json", import.meta.url), "utf8"));
const rawGolden = (): Json =>
  JSON.parse(readFileSync(new URL("../rules/golden-cases.json", import.meta.url), "utf8"));

function specError(parse: () => unknown): SpecError {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(SpecError);
    return error as SpecError;
  }
  throw new Error("expected a SpecError, parsing succeeded");
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

describe("RULES", () => {
  it("loads the committed copy and freezes it deeply", () => {
    expect(RULES.specVersion).toBe(1);
    expect(Object.isFrozen(RULES)).toBe(true);
    expect(Object.isFrozen(RULES.shopTypes[0])).toBe(true);
    expect(Object.isFrozen(RULES.dealTable[RULES.players.min])).toBe(true);
    expect(Object.isFrozen(RULES.board.districts[0]?.grid[0])).toBe(true);
    expect(() => {
      (RULES.players as { min: number }).min = 0;
    }).toThrow(TypeError);
  });

  it("has Table 1 for every player count, one row per year", () => {
    const counts = Object.keys(RULES.dealTable).map(Number).sort((a, b) => a - b);
    expect(counts).toEqual(range(RULES.players.min, RULES.players.max));
    for (const n of counts) expect(RULES.dealTable[n]).toHaveLength(RULES.years.count);
    expect(RULES.years.labels).toHaveLength(RULES.years.count);
  });

  it("agrees with the game totals in the golden cases", () => {
    const totals = GOLDEN_CASES.game_totals;
    expect(sum(RULES.shopTypes.map((t) => t.copies))).toBe(totals.total_tiles);
    for (const n of range(RULES.players.min, RULES.players.max)) {
      const rows = RULES.dealTable[n] ?? [];
      expect(n * sum(rows.map((r) => r.kept)), `lô giữ, ${n} người`).toBe(totals.lots_kept[String(n)]);
      expect(n * sum(rows.map((r) => r.tiles)), `ô rút, ${n} người`).toBe(totals.tiles_drawn[String(n)]);
    }
  });

  it("numbers the lots 1..N with the district sizes of the golden board", () => {
    const perDistrict = RULES.board.districts.map((d) => d.grid.flat().filter((v) => v !== 0).length);
    expect(perDistrict).toEqual(GOLDEN_CASES.board.lots_per_district);
    const lots = RULES.board.districts.flatMap((d) => d.grid.flat().filter((v) => v !== 0)).sort((a, b) => a - b);
    expect(lots).toEqual(range(1, sum(perDistrict)));
  });

  it("matches the golden income table where Table 2 applies directly", () => {
    // I(n, s) for n <= s is a Table 2 lookup: incomplete below the size, complete at the size.
    for (const [key, row] of Object.entries(GOLDEN_CASES.income.by_size)) {
      const s = Number(key);
      expect(RULES.shopTypes.some((t) => t.size === s)).toBe(true);
      expect(row[s], `tiệm đủ cỡ ${s}`).toBe(RULES.income.complete[s]);
      for (const n of range(1, s - 1)) expect(row[n], `${n} ô, cỡ ${s}`).toBe(RULES.income.incomplete[n]);
    }
  });
});

describe("parseRules", () => {
  it("accepts the committed file", () => {
    expect(parseRules(rawRules())).toEqual(RULES);
  });

  it("rejects another spec_version", () => {
    const raw = rawRules();
    raw.spec_version = 2;
    expect(specError(() => parseRules(raw)).message).toContain("spec_version");
  });

  it("rejects a key the lab does not know", () => {
    const raw = rawRules();
    raw.auction_rules = { enabled: true };
    expect(specError(() => parseRules(raw)).message).toContain("auction_rules");
  });

  it("rejects a value of the wrong type and names its path", () => {
    const raw = rawRules();
    raw.shop_types[1].size = "3";
    expect(specError(() => parseRules(raw)).issues.join("\n")).toContain("shop_types[1].size");
  });

  it("rejects an unknown phase", () => {
    const raw = rawRules();
    raw.phases.push("auction");
    expect(specError(() => parseRules(raw)).issues.join("\n")).toContain(`phases[${raw.phases.length - 1}]`);
  });

  it("rejects a Table 1 without a row for every year", () => {
    const raw = rawRules();
    const n = String(raw.players.min);
    raw.deal_table[n].pop();
    const message = specError(() => parseRules(raw)).message;
    expect(message).toContain(`deal_table.${n}`);
    expect(message).toContain("years.count");
  });

  it("rejects a missing player count in Table 1", () => {
    const raw = rawRules();
    delete raw.deal_table[String(raw.players.max)];
    expect(specError(() => parseRules(raw)).message).toContain(`thiếu Bảng 1 cho ${raw.players.max} người`);
  });

  it("rejects keeping more building cards than dealt", () => {
    const raw = rawRules();
    const n = String(raw.players.min);
    raw.deal_table[n][0].kept = raw.deal_table[n][0].received + 1;
    expect(specError(() => parseRules(raw)).message).toContain(`deal_table.${n}[0]`);
  });

  it("rejects an income table without a complete payout for some size", () => {
    const raw = rawRules();
    const largest = Math.max(...raw.shop_types.map((t: { size: number }) => t.size));
    delete raw.income.complete[String(largest)];
    expect(specError(() => parseRules(raw)).message).toContain(`tiệm đủ cỡ ${largest}`);
  });

  it("rejects a duplicate shop type id", () => {
    const raw = rawRules();
    raw.shop_types[1].id = raw.shop_types[0].id;
    expect(specError(() => parseRules(raw)).message).toContain(`id "${raw.shop_types[0].id}" lặp lại`);
  });

  it("rejects a lot printed twice or a gap in the numbering", () => {
    const raw = rawRules();
    const grid: number[][] = raw.board.districts[1].grid;
    const row = grid.findIndex((cells) => cells.some((v) => v !== 0));
    const col = grid[row]!.findIndex((v) => v !== 0);
    const replaced = grid[row]![col];
    grid[row]![col] = raw.board.districts[0].grid.flat().find((v: number) => v !== 0);
    const message = specError(() => parseRules(raw)).message;
    expect(message).toContain("xuất hiện hơn một lần");
    expect(message).toContain(`thiếu ${replaced}`);
  });

  it("lists every problem in one error", () => {
    const raw = rawRules();
    raw.players.min = raw.players.max + 1;
    raw.years.labels.pop();
    const error = specError(() => parseRules(raw, "spec/rules.json"));
    expect(error.source).toBe("spec/rules.json");
    expect(error.issues.length).toBeGreaterThanOrEqual(2);
    expect(error.message.startsWith("spec/rules.json không hợp lệ")).toBe(true);
  });
});

describe("GOLDEN_CASES", () => {
  it("loads the committed copy and freezes it deeply", () => {
    expect(GOLDEN_CASES.spec_version).toBe(1);
    expect(Object.isFrozen(GOLDEN_CASES.price_zone.cases[0])).toBe(true);
    expect(parseGoldenCases(rawGolden())).toEqual(GOLDEN_CASES);
  });

  it("rejects a rational that is not written exactly", () => {
    const raw = rawGolden();
    raw.price_zone.cases[0].p_min = "93.33";
    expect(specError(() => parseGoldenCases(raw)).issues.join("\n")).toContain("price_zone.cases[0].p_min");
  });

  it("rejects a group the lab does not know", () => {
    const raw = rawGolden();
    raw.auction = { lean: null, cases: [] };
    expect(specError(() => parseGoldenCases(raw)).message).toContain("auction");
  });
});
