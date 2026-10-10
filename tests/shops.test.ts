import { describe, expect, it } from "vitest";
import { ALL_LOTS, LOT_COUNT, SHOP_TYPES, districtOf, neighboursOf, shopIncome } from "../src/engine/board.ts";
import { findShops, incomeBySeat } from "../src/engine/shops.ts";
import { GOLDEN_CASES } from "../src/rules/golden.ts";
import { RULES } from "../src/rules/index.ts";
import { emptyBoard, inducedPath, range, typeOfSize } from "./helpers.ts";

/** Places `type` tiles of `owner` on `lots` and returns the board. */
function board(...groups: { owner: number; type: string; lots: readonly number[] }[]) {
  const b = emptyBoard();
  for (const g of groups) {
    for (const lot of g.lots) {
      b.owner[lot] = g.owner;
      b.shop[lot] = g.type;
    }
  }
  return b;
}

const shopsOf = (...groups: { owner: number; type: string; lots: readonly number[] }[]) => {
  const b = board(...groups);
  return findShops(b.owner, b.shop);
};

describe("board", () => {
  it("has the lots, adjacent pairs and neighbour counts of the golden board", () => {
    expect(ALL_LOTS).toEqual(range(1, LOT_COUNT));
    const perDistrict = RULES.board.districts.map((d) => ALL_LOTS.filter((lot) => districtOf(lot) === d.id).length);
    expect(perDistrict).toEqual(GOLDEN_CASES.board.lots_per_district);
    const degrees = ALL_LOTS.map((lot) => neighboursOf(lot).length);
    expect(degrees.reduce((a, b) => a + b, 0) / 2).toBe(GOLDEN_CASES.board.adjacent_pairs);
    const histogram: Record<string, number> = {};
    for (const d of degrees) histogram[String(d)] = (histogram[String(d)] ?? 0) + 1;
    expect(histogram).toEqual(GOLDEN_CASES.board.degree_counts);
    expect(ALL_LOTS.filter((lot) => neighboursOf(lot).length === 4)).toEqual(
      GOLDEN_CASES.board.lots_with_four_neighbours,
    );
  });

  it("joins lots only inside a district and symmetrically", () => {
    for (const lot of ALL_LOTS) {
      for (const n of neighboursOf(lot)) {
        expect(districtOf(n), `lô ${lot} và ${n}`).toBe(districtOf(lot));
        expect(neighboursOf(n)).toContain(lot);
      }
    }
  });
});

describe("shopIncome", () => {
  it("matches the golden income table for every size and every count up to size + 3", () => {
    for (const [key, row] of Object.entries(GOLDEN_CASES.income.by_size)) {
      const s = Number(key);
      row.forEach((income, n) => expect(shopIncome(n, s).income, `I(${n}, ${s})`).toBe(income));
    }
  });

  it("splits an oversize shop into complete shops and a remainder", () => {
    for (const t of SHOP_TYPES) {
      const n = 2 * t.size + 1;
      const split = shopIncome(n, t.size);
      expect(split.complete).toBe(2);
      expect(split.remainder).toBe(1);
      expect(split.income).toBe(2 * (RULES.income.complete[t.size] as number) + (RULES.income.incomplete[1] as number));
    }
  });
});

describe("findShops", () => {
  it("pays a connected run of n tiles I(n, s) for every golden case", () => {
    for (const [key, row] of Object.entries(GOLDEN_CASES.income.by_size)) {
      const s = Number(key);
      const type = typeOfSize(s);
      for (const n of range(1, row.length - 1)) {
        const lots = inducedPath(n);
        const shops = shopsOf({ owner: 0, type, lots });
        expect(shops).toHaveLength(1);
        expect(shops[0]?.lots).toEqual([...lots].sort((a, b) => a - b));
        expect(shops[0]?.income, `${n} ô cỡ ${s}`).toBe(row[n]);
      }
    }
  });

  it("reproduces the rulebook examples", () => {
    for (const example of GOLDEN_CASES.rulebook_examples.cases) {
      const type = typeOfSize(example.s);
      if ("n" in example) {
        const b = board({ owner: 0, type, lots: inducedPath(example.n) });
        const shops = findShops(b.owner, b.shop);
        expect(shops, example.what).toHaveLength(1);
        expect(shops[0]?.income, example.what).toBe(example.income);
      } else {
        // Shops of the sizes in `merge`, one empty lot between consecutive shops, then a tile on each gap.
        const total = example.merge.reduce((a, b) => a + b, 0) + example.merge.length - 1;
        const path = inducedPath(total);
        const groups: number[][] = [];
        const gaps: number[] = [];
        let at = 0;
        example.merge.forEach((size, i) => {
          groups.push(path.slice(at, at + size));
          at += size;
          if (i < example.merge.length - 1) gaps.push(path[at++] as number);
        });
        const before = board(...groups.map((lots) => ({ owner: 0, type, lots })));
        const separate = findShops(before.owner, before.shop);
        expect(separate.map((s) => s.lots.length).sort(), example.what).toEqual([...example.merge].sort());
        const after = board({ owner: 0, type, lots: path });
        const joined = findShops(after.owner, after.shop);
        expect(joined, example.what).toHaveLength(1);
        const gain = (joined[0]?.income ?? 0) - separate.reduce((a, s) => a + s.income, 0);
        expect(gain, example.what).toBe(example.gain);
        expect(gaps).toHaveLength(example.merge.length - 1);
      }
    }
  });

  it("keeps tiles of different owners or different types in separate shops", () => {
    const [a, b, c] = inducedPath(3) as [number, number, number];
    const t3 = typeOfSize(3);
    const t4 = typeOfSize(4);
    const owners = shopsOf({ owner: 0, type: t3, lots: [a, b] }, { owner: 1, type: t3, lots: [c] });
    expect(owners.map((s) => [s.owner, s.lots.length])).toEqual([
      [0, 2],
      [1, 1],
    ]);
    const types = shopsOf({ owner: 0, type: t3, lots: [a, b] }, { owner: 0, type: t4, lots: [c] });
    expect(types).toHaveLength(2);
    expect(incomeBySeat(types, 2)).toEqual([shopIncome(2, 3).income + shopIncome(1, 4).income, 0]);
  });

  it("does not join tiles across a street", () => {
    // The highest lot of one district and the lowest of the next are consecutive numbers but never adjacent.
    const t = typeOfSize(3);
    for (let i = 0; i + 1 < RULES.board.districts.length; i++) {
      const here = RULES.board.districts[i]?.grid.flat() ?? [];
      const next = (RULES.board.districts[i + 1]?.grid.flat() ?? []).filter((v) => v !== 0);
      const lots = [Math.max(...here), Math.min(...next)];
      expect(shopsOf({ owner: 0, type: t, lots }), `lô ${lots.join(" và ")}`).toHaveLength(2);
    }
  });

  it("sorts shops by owner, then by their smallest lot", () => {
    const path = inducedPath(5);
    const t = typeOfSize(6);
    const shops = shopsOf(
      { owner: 1, type: t, lots: [path[0] as number] },
      { owner: 0, type: t, lots: [path[2] as number] },
      { owner: 0, type: t, lots: [path[4] as number] },
    );
    expect(shops.map((s) => s.owner)).toEqual([0, 0, 1]);
    expect((shops[0]?.lots[0] as number) < (shops[1]?.lots[0] as number)).toBe(true);
  });
});
