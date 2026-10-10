/**
 * The rules engine. Browser-safe: nothing under src/engine uses a Node API (checked by tsconfig.browser.json).
 */
export { decide, runGame, type Agent, type AgentContext, type AgentFactory, type GameRun, type SeatSpec } from "./agent.ts";
export {
  ALL_LOTS,
  LOT_COUNT,
  SHOP_IDS,
  SHOP_TYPES,
  districtOf,
  isLot,
  neighboursOf,
  shopIncome,
  shopIndex,
  shopType,
  type ShopIncome,
} from "./board.ts";
export { RULES_FINGERPRINT } from "./fingerprint.ts";
export {
  DEFAULT_MAX_OFFER_PARTIES,
  DEFAULT_MAX_TRADE_ROUNDS,
  Game,
  IllegalActionError,
  MONEY_UNIT,
  lotTradable,
  moneyPaidBy,
  partiesOf,
  rankSeats,
  resolveConfig,
  type GameConfig,
  type ResolvedGameConfig,
} from "./game.ts";
export { observe, publicView, type GamePhase, type GameState, type PublicView } from "./observation.ts";
export { MAX_SEED, Rng, STREAM, isSeed, mixSeed } from "./rng.ts";
export { findShops, incomeBySeat, type Shop } from "./shops.ts";
export type * from "./types.ts";
