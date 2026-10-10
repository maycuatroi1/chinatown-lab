/**
 * Bots by name, as npm run sim and the replays name them. Browser-safe: no Node API.
 */
import type { AgentFactory, SeatSpec } from "../engine/agent.ts";
import { createRandomBot } from "./random.ts";

export const BOTS: Readonly<Record<string, AgentFactory>> = Object.freeze({
  random: createRandomBot,
});

export const BOT_NAMES: readonly string[] = Object.keys(BOTS);

/** The seat spec of the bot called `name`; throws for an unknown name. */
export function botSeat(name: string): SeatSpec {
  const create = BOTS[name];
  if (create === undefined) throw new RangeError(`không có bot "${name}"; có: ${BOT_NAMES.join(", ")}`);
  return { name, create };
}
