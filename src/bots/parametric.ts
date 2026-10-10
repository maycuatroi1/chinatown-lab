/**
 * Parametric bot: the policy bot steered by a parameter vector (`POLICY_PARAM_SPECS`), so that every trading,
 * keeping and placing decision is a function of the observation and the vector. The default vector gives the
 * heuristic bot's play, decision for decision. Browser-safe: no Node API.
 */
import type { AgentFactory, SeatSpec } from "../engine/agent.ts";
import { DEFAULT_POLICY_VECTOR, paramsFromVector, type PolicyParams } from "./params.ts";
import { policyBot } from "./policy.ts";

/** The factory of a parametric bot with `vector`, in `POLICY_PARAM_SPECS` order; entries are clamped to bounds. */
export function createParametricBot(vector: readonly number[] = DEFAULT_POLICY_VECTOR): AgentFactory {
  return policyBot(paramsFromVector(vector));
}

/** A seat for a parametric bot, named `name` in the replay. */
export function parametricSeat(name: string, params: PolicyParams | readonly number[]): SeatSpec {
  const create = Array.isArray(params) ? createParametricBot(params) : policyBot(params as PolicyParams);
  return { name, create };
}
