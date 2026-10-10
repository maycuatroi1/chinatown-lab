import { readFileSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { runGame } from "../src/engine/agent.ts";
import { RULES_FINGERPRINT } from "../src/engine/fingerprint.ts";
import { ReplayMismatchError, replayGame } from "../src/replay/replay.ts";
import { ReplayFormatError, parseReplay, replayJsonSchema, type Replay, type ReplayEvent } from "../src/replay/schema.ts";
import { serializeReplay } from "../src/replay/serialize.ts";
import { RULES } from "../src/rules/index.ts";
import { randomSeats, range } from "./helpers.ts";

const SCHEMA_FILE = new URL("../schemas/replay.schema.json", import.meta.url);
const FIXTURE = new URL("./fixtures/4p-seed7.replay.json", import.meta.url);
const PLAYER_COUNTS = range(RULES.players.min, RULES.players.max);

const ajv = new Ajv2020({ strict: true, allErrors: true });
const validate = ajv.compile(JSON.parse(readFileSync(SCHEMA_FILE, "utf8")) as object);

const play = (players: number, seed: number) => runGame({ players, seed }, randomSeats(players));
const reread = (replay: Replay): Replay => JSON.parse(serializeReplay(replay)) as Replay;

function mismatch(raw: unknown): ReplayMismatchError {
  try {
    replayGame(raw);
  } catch (error) {
    expect(error).toBeInstanceOf(ReplayMismatchError);
    return error as ReplayMismatchError;
  }
  throw new Error("replay bị sửa mà vẫn phát lại được");
}

describe("replay determinism", () => {
  for (const players of PLAYER_COUNTS) {
    it(`${players} người: same seed and bots give the same bytes, another seed does not`, () => {
      const a = serializeReplay(play(players, 7).replay);
      const b = serializeReplay(play(players, 7).replay);
      expect(a).toBe(b);
      expect(serializeReplay(play(players, 8).replay)).not.toBe(a);
    });
  }

  it("writes the same bytes after a round trip through JSON", () => {
    const text = serializeReplay(play(4, 3).replay);
    expect(serializeReplay(JSON.parse(text) as Replay)).toBe(text);
    expect(text.endsWith("}\n")).toBe(true);
  });
});

describe("replay schema", () => {
  it("is the JSON Schema generated from src/replay/schema.ts (run npm run replay-schema after a change)", () => {
    expect(readFileSync(SCHEMA_FILE, "utf8")).toBe(replayJsonSchema());
  });

  it("accepts every replay the engine writes, for 3, 4 and 5 players", () => {
    for (const players of PLAYER_COUNTS) {
      for (const seed of [1, 2]) {
        const replay = reread(play(players, seed).replay);
        expect(validate(replay), JSON.stringify(validate.errors)).toBe(true);
        expect(() => parseReplay(replay)).not.toThrow();
      }
    }
  });

  it("rejects a value that is not a replay, in zod and in the JSON Schema alike", () => {
    const good = reread(play(3, 1).replay);
    const broken: unknown[] = [
      { ...good, format: "other" },
      { ...good, events: [...good.events, { type: "auction", year: 1 }] },
      { ...good, result: { ...good.result, winners: [] } },
      { ...good, config: { ...good.config, seed: -1 } },
      (({ result: _r, ...rest }) => rest)(good),
    ];
    for (const value of broken) {
      expect(validate(value)).toBe(false);
      expect(() => parseReplay(value)).toThrow(ReplayFormatError);
    }
  });

  it("rejects per-seat lists whose length is not the number of players", () => {
    const good = reread(play(3, 1).replay);
    const short = { ...good, result: { ...good.result, money: good.result.money.slice(1) } };
    expect(() => parseReplay(short)).toThrow(/result\.money/);
  });
});

describe("replayGame", () => {
  for (const players of PLAYER_COUNTS) {
    it(`${players} người: rebuilds the final state and the scores`, () => {
      const run = play(players, 12);
      const check = replayGame(reread(run.replay));
      expect(check.result).toEqual(run.result);
      expect(check.state).toEqual(run.game.state);
      expect(check.state.money).toEqual(run.replay.result.money);
    });
  }

  it("replays the committed fixture: old replays stay readable", () => {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Replay;
    expect(validate(fixture), JSON.stringify(validate.errors)).toBe(true);
    const check = replayGame(fixture, "tests/fixtures/4p-seed7.replay.json");
    expect([...check.result.score]).toEqual(fixture.result.score);
    expect(serializeReplay(fixture)).toBe(readFileSync(FIXTURE, "utf8"));
  });

  it("refuses a replay recorded under other rules", () => {
    const replay = reread(play(3, 2).replay);
    const other = { ...replay, rules: { ...replay.rules, fingerprint: RULES_FINGERPRINT === "0".repeat(14) ? "1".repeat(14) : "0".repeat(14) } };
    expect(mismatch(other).message).toMatch(/luật khác/);
  });

  it("finds the first event that the engine does not reproduce", () => {
    const replay = reread(play(4, 5).replay);

    // A dealt card swapped for another: the seed deals something else.
    const dealt = structuredClone(replay);
    const deal = dealt.events[0] as Extract<ReplayEvent, { type: "deal" }>;
    const kept = (dealt.events[1] as Extract<ReplayEvent, { type: "keep" }>).kept;
    const spare = deal.hands[0]!.findIndex((lot) => !kept.includes(lot));
    deal.hands[0]![spare] = deal.hands[0]![spare]! === 1 ? 2 : 1;
    expect(mismatch(dealt).eventIndex).toBe(0);

    // A snapshot that does not match the board.
    const snap = structuredClone(replay);
    const at = snap.events.findIndex((e) => e.type === "phase_end" && e.phase === "earn_income");
    (snap.events[at] as Extract<ReplayEvent, { type: "phase_end" }>).state.money[0]! += 10;
    expect(mismatch(snap).eventIndex).toBe(at);

    // A different result.
    const result = structuredClone(replay);
    result.result.score[0]! += 10;
    expect(mismatch(result).message).toMatch(/kết quả khác/);

    // Another seed deals other cards, so the recorded keeps are no longer legal.
    expect(mismatch({ ...replay, config: { ...replay.config, seed: replay.config.seed + 1 } }).message).toMatch(/keep/);
  });

  it("reports an illegal or missing decision", () => {
    const replay = reread(play(3, 6).replay);

    const illegal = structuredClone(replay);
    const keep = illegal.events.find((e): e is Extract<ReplayEvent, { type: "keep" }> => e.type === "keep")!;
    keep.kept[0] = (illegal.events[0] as Extract<ReplayEvent, { type: "deal" }>).hands[1]![0]!;
    expect(mismatch(illegal).message).toMatch(/không nằm trong/);

    const missing = structuredClone(replay);
    missing.events.splice(
      missing.events.findIndex((e) => e.type === "pass"),
      1,
    );
    expect(mismatch(missing).message).toMatch(/quyết định|sự kiện/);
  });

  it("rejects a value that is not a replay", () => {
    expect(() => replayGame({ format: "chinatown-replay" })).toThrow(ReplayFormatError);
  });
});
