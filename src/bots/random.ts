/**
 * Random bot: random legal decisions, built only from its observation. It is the baseline the other bots must beat
 * and the bot that exercises the engine in npm run sim. Browser-safe: no Node API.
 */
import { RULES } from "../rules/index.ts";
import { SHOP_IDS, type ShopId } from "../engine/board.ts";
import { MONEY_UNIT, lotTradable, moneyPaidBy } from "../engine/game.ts";
import type { Agent, AgentContext } from "../engine/agent.ts";
import type { Rng } from "../engine/rng.ts";
import type { Observation, Offer, Placement, Transfer } from "../engine/types.ts";

/** Chance to propose an offer on a trade turn. */
const PROPOSE = 0.25;
/** Chance that an offer, when proposing, has three parties. */
const THREE_PARTY = 0.2;
/** Chance to accept an offer the bot can pay. */
const ACCEPT = 0.35;
/** Chance to place each tile it can place, before the last year. */
const PLACE = 0.7;
/** Largest amount of money in one random transfer, in bills of MONEY_UNIT. */
const MAX_BILLS = 5;

const tradable = new Set(RULES.tradeRules.tradable);

/** Something a seat could give: a lot, one tile of a type, or some money. */
type Asset = { kind: "lot"; lot: number } | { kind: "tile"; shop: ShopId } | { kind: "money" };

function lotsOf(obs: Observation, seat: number) {
  return obs.lots.filter((l) => l.owner === seat);
}

/** Assets of `seat` the bot can see and the rules let it trade. Money is included only when `withMoney`. */
function assetsOf(obs: Observation, seat: number, withMoney: boolean): Asset[] {
  const out: Asset[] = [];
  for (const l of lotsOf(obs, seat)) if (lotTradable(l.shop !== null)) out.push({ kind: "lot", lot: l.lot });
  if (tradable.has("shop_tile_in_hand")) {
    const hand = obs.hands[seat] ?? {};
    for (const id of SHOP_IDS) if ((hand[id] ?? 0) > 0) out.push({ kind: "tile", shop: id });
  }
  if (withMoney && tradable.has("money")) out.push({ kind: "money" });
  return out;
}

function transferOf(asset: Asset, from: number, to: number, rng: Rng, cap: number): Transfer | null {
  switch (asset.kind) {
    case "lot":
      return { kind: "lot", lot: asset.lot, from, to };
    case "tile":
      return { kind: "tile", shop: asset.shop, count: 1, from, to };
    case "money": {
      const bills = Math.min(MAX_BILLS, Math.floor(cap / MONEY_UNIT));
      if (bills < 1) return null;
      return { kind: "money", amount: (1 + rng.int(bills)) * MONEY_UNIT, from, to };
    }
  }
}

function randomOffer(obs: Observation, rng: Rng, maxParties: number): Offer | null {
  const me = obs.seat;
  const others = Array.from({ length: obs.players }, (_, k) => k).filter((k) => k !== me);
  const parties = [me, ...rng.shuffle(others).slice(0, maxParties >= 3 && rng.chance(THREE_PARTY) ? 2 : 1)];
  // Each party gives one asset to the next party around the circle. The bot knows only its own money, so it
  // asks others for at most MAX_BILLS bills and lets them refuse what they cannot pay.
  const transfers: Transfer[] = [];
  for (let i = 0; i < parties.length; i++) {
    const from = parties[i] as number;
    const to = parties[(i + 1) % parties.length] as number;
    const giverIsMe = from === me;
    const assets = assetsOf(obs, from, true).filter((a) => a.kind !== "money" || !giverIsMe || obs.money >= MONEY_UNIT);
    if (assets.length === 0) return null;
    const cap = giverIsMe ? obs.money : MAX_BILLS * MONEY_UNIT;
    const transfer = transferOf(rng.pick(assets), from, to, rng, cap);
    if (transfer === null) return null;
    transfers.push(transfer);
  }
  // Money for money is no trade; skip it.
  if (transfers.every((t) => t.kind === "money")) return null;
  return { transfers };
}

export function createRandomBot(context: AgentContext): Agent {
  const { rng } = context;
  return {
    keep(request) {
      return rng.shuffle([...request.dealt]).slice(0, request.keep);
    },
    trade(request) {
      if (!rng.chance(PROPOSE)) return null;
      return randomOffer(request.observation, rng, request.maxParties);
    },
    respond(request) {
      if (moneyPaidBy(request.offer, request.seat) > request.observation.money) return false;
      return rng.chance(ACCEPT);
    },
    place(request) {
      const obs = request.observation;
      const empty = rng.shuffle(lotsOf(obs, obs.seat).filter((l) => l.shop === null).map((l) => l.lot));
      const tiles: ShopId[] = [];
      const hand = obs.hands[obs.seat] ?? {};
      for (const id of SHOP_IDS) for (let k = 0; k < (hand[id] ?? 0); k++) tiles.push(id);
      rng.shuffle(tiles);
      const placements: Placement[] = [];
      for (let i = 0; i < Math.min(empty.length, tiles.length); i++) {
        if (request.lastYear || rng.chance(PLACE)) placements.push({ lot: empty[i] as number, shop: tiles[i] as ShopId });
      }
      return placements;
    },
  };
}
