/**
 * Heuristic bot: the policy bot with the default parameter vector, which follows the procedure of
 * ../chinatown-harness/research/chien-thuat-thuong-luong.md as written (opening at a quarter of the way to the fair
 * price, lambda by rank of projected score, option values weighed when keeping cards and placing tiles). It is the
 * fixed opponent that self-play measures against. Browser-safe: no Node API.
 */
import type { AgentFactory } from "../engine/agent.ts";
import { DEFAULT_POLICY_PARAMS } from "./params.ts";
import { policyBot } from "./policy.ts";

export const createHeuristicBot: AgentFactory = policyBot(DEFAULT_POLICY_PARAMS);
