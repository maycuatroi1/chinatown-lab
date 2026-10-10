/**
 * The golden cases of the valuation module, read from rules/golden-cases.json and checked when this module loads.
 * Tests compare against these values instead of copying numbers into test code.
 */
import rawGolden from "../../rules/golden-cases.json" with { type: "json" };
import { parseGoldenCases, type GoldenCases } from "./schema.ts";

export const GOLDEN_CASES: GoldenCases = parseGoldenCases(rawGolden, "rules/golden-cases.json");

export { parseGoldenCases, type GoldenCases } from "./schema.ts";
