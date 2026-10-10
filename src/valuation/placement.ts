/**
 * Best placement of a seat's tiles in hand on its own empty lots, and the yearly income it reaches.
 *
 * The marginal value of a lot or a tile is measured against this best plan, not against the board as it is: the
 * baseline of a deal is the best the seat can do without it (Lean `moc_hien_trang_thoi_phong`). The search is exact
 * in the usual case. Shops only join through the seat's own lots, so the empty lots split into independent groups
 * (two empty lots share a group when they are adjacent or touch the same built shop); each group is enumerated on
 * its own, recording the best income for every multiset of tiles it uses, and a knapsack over the hand combines the
 * groups. A group whose enumeration would exceed `searchLimit` assignments falls back to a greedy plan, and the
 * result says `exact: false`. Browser-safe: no Node API.
 */
import { LOT_COUNT, neighboursOf, SHOP_IDS, SHOP_TYPES, type ShopId } from "../engine/board.ts";
import { shopYearIncome } from "./income.ts";

/** What one seat holds: its lots, the tiles on the board (all seats), and its hand by type index. */
export interface Holdings {
  /** Lots of the seat, ascending. */
  readonly lots: readonly number[];
  /** `shopAt[lot]`: type index of the tile on the lot, or -1; index 0 unused. Covers the whole board. */
  readonly shopAt: ArrayLike<number>;
  /** `hand[t]`: tiles of type index t in hand. */
  readonly hand: readonly number[];
}

export interface PlacementPlan {
  /** Yearly income of the tiles already on the seat's lots. */
  readonly current: number;
  /** Yearly income after the placements. */
  readonly income: number;
  /** Placements that reach `income`, by lot. */
  readonly placements: readonly { readonly lot: number; readonly shop: ShopId }[];
  /** False when a group was too large to enumerate and a greedy plan stands in for it. */
  readonly exact: boolean;
}

/** Default cap on the assignments enumerated for one group of empty lots. */
export const DEFAULT_SEARCH_LIMIT = 200_000;

const SIZES: readonly number[] = SHOP_TYPES.map((t) => t.size);
const incomeCache: number[][] = SHOP_TYPES.map(() => []);

/** I(n, s) of type index t, cached. */
function incomeOf(t: number, n: number): number {
  const row = incomeCache[t] as number[];
  let v = row[n];
  if (v === undefined) {
    v = shopYearIncome(n, SIZES[t] as number);
    row[n] = v;
  }
  return v;
}

interface Comp {
  readonly type: number;
  readonly size: number;
}

/** One group of empty lots that interact, with the built shops they touch. */
interface Group {
  /** Lots of the group, ascending. */
  readonly lots: number[];
  /** `adjLots[i]`: local indexes of the group lots adjacent to lot i. */
  readonly adjLots: number[][];
  /** `adjComps[i]`: local indexes of the touched shops adjacent to lot i. */
  readonly adjComps: number[][];
  readonly comps: Comp[];
  /** Income of the touched shops as they are. */
  readonly base: number;
}

/** Union-find over 0..n-1, path halving. */
function makeSets(n: number): { find: (x: number) => number; union: (a: number, b: number) => void } {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let y = x;
    while (parent[y] !== y) {
      parent[y] = parent[parent[y] as number] as number;
      y = parent[y] as number;
    }
    return y;
  };
  return {
    find,
    union: (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
    },
  };
}

/** Income of a group's touched shops plus the tiles `assign` puts on its lots (type index, or -1 for none). */
function groupIncome(g: Group, assign: ArrayLike<number>): number {
  const nc = g.comps.length;
  const n = g.lots.length;
  const sets = makeSets(nc + n);
  for (let i = 0; i < n; i++) {
    const t = assign[i] as number;
    if (t < 0) continue;
    for (const c of g.adjComps[i] as number[]) if ((g.comps[c] as Comp).type === t) sets.union(nc + i, c);
    for (const j of g.adjLots[i] as number[]) if (j > i && assign[j] === t) sets.union(nc + i, nc + j);
  }
  const tiles = new Map<number, number>();
  const typeOf = new Map<number, number>();
  for (let c = 0; c < nc; c++) {
    const root = sets.find(c);
    const comp = g.comps[c] as Comp;
    tiles.set(root, (tiles.get(root) ?? 0) + comp.size);
    typeOf.set(root, comp.type);
  }
  for (let i = 0; i < n; i++) {
    const t = assign[i] as number;
    if (t < 0) continue;
    const root = sets.find(nc + i);
    tiles.set(root, (tiles.get(root) ?? 0) + 1);
    typeOf.set(root, t);
  }
  let total = 0;
  for (const [root, count] of tiles) total += incomeOf(typeOf.get(root) as number, count);
  return total;
}

/** Splits the seat's lots into built shops and groups of interacting empty lots. */
function analyse(h: Holdings): { current: number; groups: Group[] } {
  const mine = new Uint8Array(LOT_COUNT + 1);
  for (const lot of h.lots) mine[lot] = 1;
  const compOf = new Int32Array(LOT_COUNT + 1).fill(-1);
  const comps: Comp[] = [];
  let current = 0;
  for (const start of h.lots) {
    const type = h.shopAt[start] as number;
    if (type < 0 || compOf[start] !== -1) continue;
    const id = comps.length;
    let size = 0;
    const stack = [start];
    compOf[start] = id;
    while (stack.length > 0) {
      const lot = stack.pop() as number;
      size++;
      for (const next of neighboursOf(lot)) {
        if (mine[next] && compOf[next] === -1 && h.shopAt[next] === type) {
          compOf[next] = id;
          stack.push(next);
        }
      }
    }
    comps.push({ type, size });
    current += incomeOf(type, size);
  }

  const empties = h.lots.filter((lot) => (h.shopAt[lot] as number) < 0);
  const index = new Map(empties.map((lot, i) => [lot, i]));
  const sets = makeSets(empties.length);
  const firstEmptyOfComp = new Map<number, number>();
  empties.forEach((lot, i) => {
    for (const next of neighboursOf(lot)) {
      if (!mine[next]) continue;
      const j = index.get(next);
      if (j !== undefined) sets.union(i, j);
      const c = compOf[next] as number;
      if (c >= 0) {
        const other = firstEmptyOfComp.get(c);
        if (other === undefined) firstEmptyOfComp.set(c, i);
        else sets.union(i, other);
      }
    }
  });

  const byRoot = new Map<number, number[]>();
  empties.forEach((lot, i) => {
    const root = sets.find(i);
    const list = byRoot.get(root);
    if (list === undefined) byRoot.set(root, [lot]);
    else list.push(lot);
  });
  const groups: Group[] = [];
  for (const lots of byRoot.values()) {
    const local = new Map(lots.map((lot, i) => [lot, i]));
    const compLocal = new Map<number, number>();
    const groupComps: Comp[] = [];
    const adjLots: number[][] = [];
    const adjComps: number[][] = [];
    for (const lot of lots) {
      const ls: number[] = [];
      const cs: number[] = [];
      for (const next of neighboursOf(lot)) {
        if (!mine[next]) continue;
        const j = local.get(next);
        if (j !== undefined) ls.push(j);
        const c = compOf[next] as number;
        if (c >= 0) {
          let k = compLocal.get(c);
          if (k === undefined) {
            k = groupComps.length;
            compLocal.set(c, k);
            groupComps.push(comps[c] as Comp);
          }
          if (!cs.includes(k)) cs.push(k);
        }
      }
      adjLots.push(ls);
      adjComps.push(cs);
    }
    const base = groupComps.reduce((a, c) => a + incomeOf(c.type, c.size), 0);
    groups.push({ lots, adjLots, adjComps, comps: groupComps, base });
  }
  return { current, groups };
}

interface Choice {
  readonly gain: number;
  readonly assign: Int8Array;
}

/**
 * Best gain of group `g` for every usage of the hand, keyed by a mixed-radix code of the tiles used per hand
 * type. `types[k]` is the type index of hand slot k, `counts[k]` its tiles, `radix[k]` its place value.
 */
function enumerateGroup(
  g: Group,
  types: readonly number[],
  counts: readonly number[],
  radix: readonly number[],
): Map<number, Choice> {
  const n = g.lots.length;
  const assign = new Int8Array(n).fill(-1);
  const used = new Array<number>(types.length).fill(0);
  const best = new Map<number, Choice>();
  const visit = (i: number, key: number): void => {
    if (i === n) {
      const gain = groupIncome(g, assign) - g.base;
      const prev = best.get(key);
      if (prev === undefined || gain > prev.gain) best.set(key, { gain, assign: assign.slice() });
      return;
    }
    assign[i] = -1;
    visit(i + 1, key);
    for (let k = 0; k < types.length; k++) {
      if ((used[k] as number) >= (counts[k] as number)) continue;
      used[k] = (used[k] as number) + 1;
      assign[i] = types[k] as number;
      visit(i + 1, key + (radix[k] as number));
      used[k] = (used[k] as number) - 1;
    }
    assign[i] = -1;
  };
  visit(0, 0);
  return best;
}

/** Greedy plan for the whole seat: place the tile that adds most, until no placement adds anything. */
function greedy(groups: readonly Group[], hand: readonly number[]): { gain: number; assigns: Int8Array[] } {
  const left = [...hand];
  const assigns = groups.map((g) => new Int8Array(g.lots.length).fill(-1));
  const incomes = groups.map((g, k) => groupIncome(g, assigns[k] as Int8Array));
  let gain = 0;
  for (;;) {
    let bestAdd = 0;
    let pk = -1;
    let pi = -1;
    let pt = -1;
    for (let k = 0; k < groups.length; k++) {
      const g = groups[k] as Group;
      const a = assigns[k] as Int8Array;
      for (let i = 0; i < g.lots.length; i++) {
        if ((a[i] as number) >= 0) continue;
        for (let t = 0; t < left.length; t++) {
          if ((left[t] as number) <= 0) continue;
          a[i] = t;
          const add = groupIncome(g, a) - (incomes[k] as number);
          a[i] = -1;
          if (add > bestAdd) {
            bestAdd = add;
            pk = k;
            pi = i;
            pt = t;
          }
        }
      }
    }
    if (pk < 0) break;
    (assigns[pk] as Int8Array)[pi] = pt;
    left[pt] = (left[pt] as number) - 1;
    incomes[pk] = (incomes[pk] as number) + bestAdd;
    gain += bestAdd;
  }
  return { gain, assigns };
}

function placementsOf(groups: readonly Group[], assigns: readonly Int8Array[]): { lot: number; shop: ShopId }[] {
  const out: { lot: number; shop: ShopId }[] = [];
  groups.forEach((g, k) => {
    const a = assigns[k] as Int8Array;
    g.lots.forEach((lot, i) => {
      const t = a[i] as number;
      if (t >= 0) out.push({ lot, shop: SHOP_IDS[t] as ShopId });
    });
  });
  return out.sort((x, y) => x.lot - y.lot);
}

/** The best placement of `h.hand` on the empty lots of `h.lots`, and the yearly income it reaches. */
export function planPlacement(h: Holdings, searchLimit: number = DEFAULT_SEARCH_LIMIT): PlacementPlan {
  const { current, groups } = analyse(h);
  const types: number[] = [];
  const counts: number[] = [];
  h.hand.forEach((c, t) => {
    if (c > 0) {
      types.push(t);
      counts.push(c);
    }
  });
  if (groups.length === 0 || types.length === 0) return { current, income: current, placements: [], exact: true };

  const tooLarge = groups.some((g) => (types.length + 1) ** g.lots.length > searchLimit);
  if (tooLarge) {
    const { gain, assigns } = greedy(groups, h.hand);
    return { current, income: current + gain, placements: placementsOf(groups, assigns), exact: false };
  }

  const radix: number[] = [];
  let states = 1;
  for (const c of counts) {
    radix.push(states);
    states *= c + 1;
  }
  const digits = (key: number, k: number) => Math.floor(key / (radix[k] as number)) % ((counts[k] as number) + 1);
  const fits = (u: number, v: number) => {
    for (let k = 0; k < counts.length; k++) if (digits(u, k) + digits(v, k) > (counts[k] as number)) return false;
    return true;
  };

  // Knapsack over the hand: best[u] is the best total gain of the groups so far using exactly the tiles of u.
  let best = new Float64Array(states).fill(-Infinity);
  best[0] = 0;
  const tables: Map<number, Choice>[] = [];
  const back: Int32Array[] = [];
  for (const g of groups) {
    const table = enumerateGroup(g, types, counts, radix);
    tables.push(table);
    const next = new Float64Array(states).fill(-Infinity);
    const from = new Int32Array(states).fill(-1);
    for (let u = 0; u < states; u++) {
      const have = best[u] as number;
      if (have === -Infinity) continue;
      for (const [v, choice] of table) {
        if (!fits(u, v)) continue;
        const total = have + choice.gain;
        if (total > (next[u + v] as number)) {
          next[u + v] = total;
          from[u + v] = v;
        }
      }
    }
    back.push(from);
    best = next;
  }

  const tilesUsed = (key: number) => counts.reduce((a, _, k) => a + digits(key, k), 0);
  let end = 0;
  for (let u = 1; u < states; u++) {
    const b = best[u] as number;
    const e = best[end] as number;
    if (b > e || (b === e && tilesUsed(u) < tilesUsed(end))) end = u;
  }
  const gain = best[end] as number;
  const assigns: Int8Array[] = new Array<Int8Array>(groups.length);
  let key = end;
  for (let k = groups.length - 1; k >= 0; k--) {
    const v = (back[k] as Int32Array)[key] as number;
    assigns[k] = ((tables[k] as Map<number, Choice>).get(v) as Choice).assign;
    key -= v;
  }
  return { current, income: current + gain, placements: placementsOf(groups, assigns), exact: true };
}
