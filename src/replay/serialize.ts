/**
 * Deterministic text form of a replay: the top-level fields one per line, then one event per line, so two runs
 * with the same seed and bots give the same bytes and a replay diffs well in git. Every number in a replay is an
 * integer, so the text does not depend on float formatting. Browser-safe: no Node API.
 */
import { parseReplay, type Replay } from "./schema.ts";

/**
 * Writes `replay` as text. Keys come in schema order because the replay is passed through `parseReplay` first,
 * so a replay built in code and the same replay read back from a file give the same bytes.
 */
export function serializeReplay(replay: Replay): string {
  const r = parseReplay(replay);
  const field = (key: string, value: unknown) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  const events = r.events.length === 0 ? "[]" : `[\n${r.events.map((e) => `    ${JSON.stringify(e)}`).join(",\n")}\n  ]`;
  const lines = [
    field("format", r.format),
    field("version", r.version),
    field("rules", r.rules),
    field("config", r.config),
    field("seats", r.seats),
    `  "events": ${events}`,
    field("result", r.result),
  ];
  return `{\n${lines.join(",\n")}\n}\n`;
}
