/**
 * The rules the lab plays by, read from rules/rules.json and checked when this module loads.
 *
 * Import `RULES` instead of writing a rule value in code. A rules/rules.json that does not match the expected
 * shape makes this import throw a `SpecError` naming every problem.
 */
import rawRules from "../../rules/rules.json" with { type: "json" };
import { parseRules, type Rules } from "./schema.ts";

export const RULES: Rules = parseRules(rawRules, "rules/rules.json");

export {
  PHASES,
  TRADABLES,
  SpecError,
  parseRules,
  type DealRow,
  type District,
  type Phase,
  type Rules,
  type ShopType,
  type Tradable,
} from "./schema.ts";
