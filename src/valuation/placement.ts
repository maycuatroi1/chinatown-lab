/**
 * Best placement of a seat's tiles in hand on its own empty lots, and the yearly income it reaches.
 *
 * The marginal value of a lot or a tile is measured against this best plan, not against the board as it is: the
 * baseline of a deal is the best the seat can do without it (Lean `moc_hien_trang_thoi_phong`). The search is exact
 * in the usual case. Shops only join through the seat's own lots, so the empty lots split into independent groups
 * (two empty lots share a group when they are adjacent or touch the same built shop); each group is enumerated on
 * its own, recording the best income for every multiset of tiles it uses, and a knapsack over the hand combines the
 * groups. A group whose enumeration would exceed `searchLimit` assignments falls back to a greedy plan, and the
 * result says `exact: false`.
 *
 * A plan depends only on the seat's lots, the tiles on those lots and its hand, so `planPlacement` keeps the plans it
 * has computed in a bounded cache keyed by exactly that; the bots value the same holdings many times in a game.
 * Browser-safe: no Node API.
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

/** Union-find over 0..n-1: every element its own set. */
function makeSets(n: number): Int32Array {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  return parent;
}

/** Root of x's set, with path halving. */
function findRoot(parent: Int32Array, x: number): number {
  let y = x;
  while (parent[y] !== y) {
    parent[y] = parent[parent[y] as number] as number;
    y = parent[y] as number;
  }
  return y;
}

/** Joins the sets of a and b under the smaller root. */
function unite(parent: Int32Array, a: number, b: number): void {
  const ra = findRoot(parent, a);
  const rb = findRoot(parent, b);
  if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
}

/** Income of a group's touched shops plus the tiles `assign` puts on its lots (type index, or -1 for none). */
function groupIncome(g: Group, assign: ArrayLike<number>): number {
  const nc = g.comps.length;
  const n = g.lots.length;
  const sets = makeSets(nc + n);
  for (let i = 0; i < n; i++) {
    const t = assign[i] as number;
    if (t < 0) continue;
    for (const c of g.adjComps[i] as number[]) if ((g.comps[c] as Comp).type === t) unite(sets, nc + i, c);
    for (const j of g.adjLots[i] as number[]) if (j > i && assign[j] === t) unite(sets, nc + i, nc + j);
  }
  // Tiles and type of each set, at its root.
  const tiles = new Int32Array(nc + n);
  const typeOf = new Int32Array(nc + n).fill(-1);
  for (let c = 0; c < nc; c++) {
    const root = findRoot(sets, c);
    const comp = g.comps[c] as Comp;
    tiles[root] = (tiles[root] as number) + comp.size;
    typeOf[root] = comp.type;
  }
  for (let i = 0; i < n; i++) {
    const t = assign[i] as number;
    if (t < 0) continue;
    const root = findRoot(sets, nc + i);
    tiles[root] = (tiles[root] as number) + 1;
    typeOf[root] = t;
  }
  let total = 0;
  for (let x = 0; x < nc + n; x++) if ((tiles[x] as number) > 0) total += incomeOf(typeOf[x] as number, tiles[x] as number);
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
      if (j !== undefined) unite(sets, i, j);
      const c = compOf[next] as number;
      if (c >= 0) {
        const other = firstEmptyOfComp.get(c);
        if (other === undefined) firstEmptyOfComp.set(c, i);
        else unite(sets, i, other);
      }
    }
  });

  const byRoot = new Map<number, number[]>();
  empties.forEach((lot, i) => {
    const root = findRoot(sets, i);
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

/** Group tables kept by `enumerateGroup`; emptied when it reaches this size. */
const GROUP_CACHE_LIMIT = 20_000;
const groupCache = new Map<string, Map<number, Choice>>();

/**
 * Best gain of group `g` for every usage of the hand, keyed by a mixed-radix code of the tiles used per hand
 * type. `types[k]` is the type index of hand slot k, `counts[k]` its tiles, `radix[k]` its place value. The
 * table depends only on the group and the hand, so it is cached: a seat valued with one lot more or less keeps
 * most of its groups.
 */
function enumerateGroup(
  g: Group,
  types: readonly number[],
  counts: readonly number[],
  radix: readonly number[],
): Map<number, Choice> {
  const key = `${types.join(",")}|${counts.join(",")}|${g.lots.join(",")}|${g.comps
    .map((c) => `${c.type}:${c.size}`)
    .join(",")}|${g.adjComps.map((a) => a.join(".")).join(",")}`;
  const cached = groupCache.get(key);
  if (cached !== undefined) return cached;
  const table = searchGroup(g, types, counts, radix);
  if (groupCache.size >= GROUP_CACHE_LIMIT) groupCache.clear();
  groupCache.set(key, table);
  return table;
}

function searchGroup(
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

/** Plans kept by `planPlacement`; the cache is emptied when it reaches this size. */
const PLAN_CACHE_LIMIT = 50_000;
const planCache = new Map<string, PlacementPlan>();

/** What a plan depends on: the search limit, the hand, and each lot of the seat with the tile on it. */
function holdingsKey(h: Holdings, searchLimit: number): string {
  let key = `${searchLimit}|${h.hand.join(",")}|`;
  for (const lot of h.lots) key += `${lot}:${h.shopAt[lot] as number},`;
  return key;
}

/** The best placement of `h.hand` on the empty lots of `h.lots`, and the yearly income it reaches. */
export function planPlacement(h: Holdings, searchLimit: number = DEFAULT_SEARCH_LIMIT): PlacementPlan {
  const key = holdingsKey(h, searchLimit);
  const cached = planCache.get(key);
  if (cached !== undefined) return cached;
  const plan = searchPlan(h, searchLimit);
  const frozen: PlacementPlan = Object.freeze({
    ...plan,
    placements: Object.freeze(plan.placements.map((p) => Object.freeze({ ...p }))),
  });
  if (planCache.size >= PLAN_CACHE_LIMIT) planCache.clear();
  planCache.set(key, frozen);
  return frozen;
}

function searchPlan(h: Holdings, searchLimit: number): PlacementPlan {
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

  // A free lot touches no other lot of the seat, empty or built: a tile on it is a lone shop whatever else is
  // placed. The free lots take the leftover tiles with the best lone income, so only the other groups go through
  // the knapsack, which keeps the search small for a seat with many scattered lots.
  const isFree = (g: Group) => g.lots.length === 1 && g.comps.length === 0;
  const linked = groups.filter((g) => !isFree(g));
  const free = groups.filter(isFree);

  const K = counts.length;
  const radix: number[] = [];
  let states = 1;
  for (const c of counts) {
    radix.push(states);
    states *= c + 1;
  }
  // digit[u * K + k]: tiles of hand slot k that usage u takes.
  const digit = new Int32Array(states * K);
  for (let u = 0; u < states; u++) {
    for (let k = 0; k < K; k++) digit[u * K + k] = Math.floor(u / (radix[k] as number)) % ((counts[k] as number) + 1);
  }
  const fits = (u: number, v: number) => {
    for (let k = 0; k < K; k++) if ((digit[u * K + k] as number) + (digit[v * K + k] as number) > (counts[k] as number)) return false;
    return true;
  };

  // Knapsack over the hand: best[u] is the best total gain of the linked groups so far using exactly the tiles of u.
  let best = new Float64Array(states).fill(-Infinity);
  best[0] = 0;
  const tables: Map<number, Choice>[] = [];
  const back: Int32Array[] = [];
  for (const g of linked) {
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

  // Hand slots by lone income, best first; the free lots take the leftover tiles in this order.
  const order = types
    .map((_, k) => k)
    .filter((k) => incomeOf(types[k] as number, 1) > 0)
    .sort((x, y) => incomeOf(types[y] as number, 1) - incomeOf(types[x] as number, 1) || x - y);
  const loneFill = (u: number): number[] => {
    const take = new Array<number>(K).fill(0);
    let left = free.length;
    for (const k of order) {
      if (left === 0) break;
      const n = Math.min(left, (counts[k] as number) - (digit[u * K + k] as number));
      take[k] = n;
      left -= n;
    }
    return take;
  };
  const tilesUsed = (u: number) => {
    let n = 0;
    for (let k = 0; k < K; k++) n += digit[u * K + k] as number;
    return n;
  };

  let end = -1;
  let endGain = -Infinity;
  let endTiles = Infinity;
  for (let u = 0; u < states; u++) {
    const b = best[u] as number;
    if (b === -Infinity) continue;
    const take = loneFill(u);
    let gain = b;
    let tiles = tilesUsed(u);
    take.forEach((n, k) => {
      gain += n * incomeOf(types[k] as number, 1);
      tiles += n;
    });
    if (gain > endGain || (gain === endGain && tiles < endTiles)) {
      end = u;
      endGain = gain;
      endTiles = tiles;
    }
  }

  const assigns = new Map<Group, Int8Array>();
  let key = end;
  for (let k = linked.length - 1; k >= 0; k--) {
    const v = (back[k] as Int32Array)[key] as number;
    assigns.set(linked[k] as Group, ((tables[k] as Map<number, Choice>).get(v) as Choice).assign);
    key -= v;
  }
  const take = loneFill(end);
  const freeByLot = free.slice().sort((x, y) => (x.lots[0] as number) - (y.lots[0] as number));
  let next = 0;
  for (const k of order) {
    for (let n = 0; n < (take[k] as number); n++) {
      assigns.set(freeByLot[next] as Group, Int8Array.of(types[k] as number));
      next++;
    }
  }
  for (const g of free) if (!assigns.has(g)) assigns.set(g, Int8Array.of(-1));
  return {
    current,
    income: current + endGain,
    placements: placementsOf(groups, groups.map((g) => assigns.get(g) as Int8Array)),
    exact: true,
  };
}
