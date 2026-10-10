/**
 * Bots by name, as npm run sim and the replays name them. Browser-safe: no Node API.
 *
 *   random      random legal decisions; the baseline
 *   heuristic   the procedure of chien-thuat-thuong-luong.md (the policy bot with the default vector)
 *   parametric  the policy bot with a parameter vector; by name, the default vector
 */
import type { AgentFactory, SeatSpec } from "../engine/agent.ts";
import { createHeuristicBot } from "./heuristic.ts";
import { createParametricBot } from "./parametric.ts";
import { createRandomBot } from "./random.ts";

export const BOTS: Readonly<Record<string, AgentFactory>> = Object.freeze({
  random: createRandomBot,
  heuristic: createHeuristicBot,
  parametric: createParametricBot(),
});

export const BOT_NAMES: readonly string[] = Object.keys(BOTS);

/** The seat spec of the bot called `name`; throws for an unknown name. */
export function botSeat(name: string): SeatSpec {
  const create = BOTS[name];
  if (create === undefined) throw new RangeError(`không có bot "${name}"; có: ${BOT_NAMES.join(", ")}`);
  return { name, create };
}

export { createHeuristicBot } from "./heuristic.ts";
export { createParametricBot, parametricSeat } from "./parametric.ts";
export { createRandomBot } from "./random.ts";
export {
  DEFAULT_POLICY_PARAMS,
  DEFAULT_POLICY_VECTOR,
  POLICY_PARAM_NAMES,
  POLICY_PARAM_SPECS,
  paramsFromVector,
  paramsToVector,
  parsePolicyParams,
  type PolicyParamName,
  type PolicyParams,
  type PolicyParamSpec,
} from "./params.ts";
export { policyBot } from "./policy.ts";
