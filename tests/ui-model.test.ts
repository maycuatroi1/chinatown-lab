import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOT_COUNT, SHOP_IDS } from "../src/engine/board.ts";
import { incomeBySeat } from "../src/engine/shops.ts";
import type { Replay } from "../src/replay/schema.ts";
import { serializeReplay } from "../src/replay/serialize.ts";
import { RULES } from "../src/rules/index.ts";
import { PHASE_LABELS, groupTransfers, shopName, transferItem } from "../src/ui/model/labels.ts";
import { FALLBACK_ICON, ICON_GRID, hasShopIcon, shopIcon } from "../src/ui/model/shop-icons.ts";
import { LoadError, loadReplay, loadReplayText, parseBots, simulateReplay } from "../src/ui/model/load.ts";
import {
  buildTimeline,
  frameOf,
  handCounts,
  incomesUpTo,
  isFinal,
  seatViews,
  shopsOf,
  startSnapshot,
  stepYear,
  tradeEvents,
} from "../src/ui/model/timeline.ts";

const FIXTURE_TEXT = readFileSync(new URL("./fixtures/4p-seed7.replay.json", import.meta.url), "utf8");
const fixture = () => JSON.parse(FIXTURE_TEXT) as Replay;
const PHASES = RULES.phases;

describe("visualizer timeline", () => {
  const replay = fixture();
  const frames = buildTimeline(replay);

  it("has the start frame, then one frame per phase of every year, in order", () => {
    expect(frames).toHaveLength(1 + RULES.years.count * PHASES.length);
    expect(frames[0]).toMatchObject({ index: 0, year: 0, phase: "start", end: -1 });
    expect(frames[0]?.state).toEqual(startSnapshot(replay.config.players));
    let k = 1;
    for (let year = 1; year <= RULES.years.count; year++) {
      for (const phase of PHASES) {
        expect(frames[k]).toMatchObject({ index: k, year, phase });
        expect(frameOf(frames, year, phase)).toBe(k);
        k++;
      }
    }
  });

  it("splits the events of the replay between the frames, each closed by its phase_end", () => {
    const rebuilt = frames.slice(1).flatMap((f) => [...f.events, replay.events[f.end]]);
    expect(rebuilt).toEqual(replay.events);
    for (const f of frames.slice(1)) expect(replay.events[f.end]).toMatchObject({ type: "phase_end", year: f.year, phase: f.phase });
  });

  it("marks the lots whose owner or tile changed in the phase", () => {
    const deal = frames[frameOf(frames, 1, "deal_building_cards")];
    const kept = replay.events.flatMap((e) => (e.type === "keep" && e.year === 1 ? e.kept : []));
    expect([...(deal?.changed ?? [])].sort((a, b) => a - b)).toEqual([...kept].sort((a, b) => a - b));
    const place = frames[frameOf(frames, 2, "place_shop_tiles")];
    const placed = replay.events.flatMap((e) => (e.type === "place" && e.year === 2 ? e.placements.map((p) => p.lot) : []));
    for (const lot of placed) expect(place?.changed.has(lot)).toBe(true);
    for (const lot of place?.changed ?? []) expect(placed).toContain(lot);
  });

  it("steps by year at the same phase, and stops at the ends", () => {
    const last = frames.length - 1;
    expect(stepYear(frames, 0, 1)).toBe(1);
    expect(stepYear(frames, 0, -1)).toBe(0);
    expect(stepYear(frames, frameOf(frames, 1, "trade"), -1)).toBe(0);
    expect(stepYear(frames, frameOf(frames, 1, "trade"), 1)).toBe(frameOf(frames, 2, "trade"));
    expect(stepYear(frames, frameOf(frames, RULES.years.count, "trade"), 1)).toBe(last);
    expect(stepYear(frames, frameOf(frames, 3, "earn_income"), -1)).toBe(frameOf(frames, 2, "earn_income"));
    expect(isFinal(frames, frames[last] as (typeof frames)[number])).toBe(true);
    expect(isFinal(frames, frames[0] as (typeof frames)[number])).toBe(false);
  });

  it("gives each seat's money, hand, lots and income at a frame, matching the result at the end", () => {
    const end = frames[frames.length - 1] as (typeof frames)[number];
    const views = seatViews(replay, end);
    expect(views.map((v) => v.money)).toEqual(replay.result.money);
    const incomes = incomesUpTo(replay, end);
    expect(incomes.map((e) => e.year)).toEqual(Array.from({ length: RULES.years.count }, (_, i) => i + 1));
    views.forEach((v, seat) => {
      expect(v.incomeTotal).toBe(incomes.reduce((n, e) => n + (e.totals[seat] ?? 0), 0));
      expect(v.builtLots).toBe(replay.result.tiles_on_board[seat]);
      expect(v.lots).toBe(end.state.owner.filter((o) => o === seat).length);
      expect(v.handSize).toBe(end.state.hands[seat]?.length);
    });
    const beforeIncome = frames[frameOf(frames, 2, "place_shop_tiles")] as (typeof frames)[number];
    expect(seatViews(replay, beforeIncome).every((v) => v.incomeThisYear === null)).toBe(true);
  });

  it("projects the income of the board as the engine pays it", () => {
    for (let year = 1; year <= RULES.years.count; year++) {
      const frame = frames[frameOf(frames, year, "earn_income")] as (typeof frames)[number];
      const paid = incomesUpTo(replay, frame).find((e) => e.year === year);
      expect(incomeBySeat(shopsOf(frame.state), replay.config.players)).toEqual(paid?.totals);
    }
  });

  it("lists the trades of the frame's year or of the game so far", () => {
    const trade3 = frames[frameOf(frames, 3, "trade")] as (typeof frames)[number];
    const ofYear = tradeEvents(replay, trade3, "year");
    expect(ofYear.every((e) => e.year === 3)).toBe(true);
    expect(ofYear).toEqual(replay.events.filter((e) => (e.type === "offer" || e.type === "pass") && e.year === 3));
    const ofGame = tradeEvents(replay, trade3, "game");
    expect(ofGame.every((e) => e.year <= 3)).toBe(true);
    expect(tradeEvents(replay, frames[frameOf(frames, 3, "draw_shop_tiles")] as (typeof frames)[number], "year")).toEqual([]);
  });

  it("counts a hand by type in spec order", () => {
    const [a, b] = SHOP_IDS as [string, string];
    expect(handCounts([b, a, b])).toEqual([
      { shop: a, count: 1 },
      { shop: b, count: 2 },
    ]);
  });
});

describe("visualizer labels", () => {
  it("names every phase of the spec", () => {
    for (const phase of PHASES) expect(PHASE_LABELS[phase].length).toBeGreaterThan(0);
  });

  it("gives every shop type of the spec an icon of its own, named after the type", () => {
    for (const id of SHOP_IDS) {
      expect(hasShopIcon(id), `biểu tượng của ${id}`).toBe(true);
      expect(shopIcon(id).parts.length, id).toBeGreaterThan(0);
      expect(shopName(id), id).toBe(RULES.shopTypes.find((t) => t.id === id)?.name);
    }
    const drawings = SHOP_IDS.map((id) => JSON.stringify(shopIcon(id).parts));
    expect(new Set(drawings).size, "mỗi loại một hình khác nhau").toBe(SHOP_IDS.length);
    expect(drawings).not.toContain(JSON.stringify(FALLBACK_ICON.parts));
    expect(new Set(SHOP_IDS.map((id) => shopIcon(id).subject)).size).toBe(SHOP_IDS.length);
  });

  it("draws a type without an icon as a shop front", () => {
    expect(hasShopIcon("no_such_shop")).toBe(false);
    expect(hasShopIcon("toString")).toBe(false);
    expect(shopIcon("no_such_shop")).toBe(FALLBACK_ICON);
  });

  it("draws every icon with absolute commands inside its grid", () => {
    for (const id of [...SHOP_IDS, "no_such_shop"]) {
      for (const part of shopIcon(id).parts) {
        expect(part.d, id).toMatch(/^M[MLHVQTCAZ0-9.\s-]*$/);
        for (const n of part.d.match(/-?\d*\.?\d+/g) ?? []) {
          expect(Number(n), `${id}: ${part.d}`).toBeGreaterThanOrEqual(0);
          expect(Number(n), `${id}: ${part.d}`).toBeLessThanOrEqual(ICON_GRID);
        }
      }
    }
  });

  it("groups the transfers of an offer by giver and receiver", () => {
    const shop = SHOP_IDS[0] as string;
    const groups = groupTransfers([
      { kind: "lot", lot: 12, from: 0, to: 1 },
      { kind: "money", amount: 20, from: 1, to: 0 },
      { kind: "tile", shop, count: 2, from: 0, to: 1 },
    ]);
    expect(groups.map((g) => [g.from, g.to, g.transfers.map((t) => t.kind)])).toEqual([
      [0, 1, ["lot", "tile"]],
      [1, 0, ["money"]],
    ]);
    expect(groups[0]?.transfers.map(transferItem)).toEqual(["lô 12", `2 ô ${shopName(shop)}`]);
    expect(transferItem({ kind: "money", amount: 20, from: 1, to: 0 })).toBe("$20k");
    expect(transferItem({ kind: "lot", lot: 12, from: 0, to: 1 })).toBe("lô 12");
  });
});

describe("visualizer loading", () => {
  it("loads a replay file and plays it back with the engine", () => {
    const loaded = loadReplayText(FIXTURE_TEXT, "4p-seed7.replay.json");
    expect(loaded.check).toEqual({ ok: true });
    expect(loaded.frames).toHaveLength(1 + RULES.years.count * PHASES.length);
  });

  it("simulates in the browser the very replay npm run sim writes", () => {
    const { players, seed } = fixture().config;
    const loaded = simulateReplay({ players, seed, bots: ["random"] });
    expect(loaded.check).toEqual({ ok: true });
    expect(serializeReplay(loaded.replay)).toBe(FIXTURE_TEXT);
    expect(loaded.fileName).toBe(`${players}p-seed${seed}.replay.json`);
  });

  it("still shows a replay the engine does not reproduce, with the reason", () => {
    const raw = fixture();
    const changed = { ...raw, result: { ...raw.result, score: raw.result.score.map((s) => s + 10) } };
    const loaded = loadReplay(changed, "sửa.json");
    expect(loaded.check.ok).toBe(false);
    expect(loaded.frames).toHaveLength(1 + RULES.years.count * PHASES.length);
  });

  it("refuses text that is not a replay, or a replay of another board", () => {
    expect(() => loadReplayText("không phải json", "a.json")).toThrow(LoadError);
    expect(() => loadReplayText("{}", "b.json")).toThrow(LoadError);
    const raw = fixture();
    const shrunk = {
      ...raw,
      events: raw.events.map((e) =>
        e.type === "phase_end" ? { ...e, state: { ...e.state, owner: e.state.owner.slice(1), shop: e.state.shop.slice(1) } } : e,
      ),
    };
    expect(() => loadReplay(shrunk, "c.json")).toThrow(`bàn theo rules.json có ${LOT_COUNT} lô`);
  });

  it("reads bot names as --bots of npm run sim does", () => {
    expect(parseBots("random", 3)).toEqual(["random", "random", "random"]);
    expect(parseBots(" random , random,random ", 3)).toEqual(["random", "random", "random"]);
    expect(parseBots("", 4)).toHaveLength(4);
    expect(() => parseBots("random,random", 3)).toThrow(LoadError);
    expect(() => parseBots("khong-co", 3)).toThrow("không có bot khong-co");
  });
});
