/**
 * The replay format: one JSON file per game, owned by this repo (seam replay-format of the chinatown cluster).
 *
 * This zod schema is the source of truth. schemas/replay.schema.json is generated from it (npm run replay-schema)
 * and is what chinatown-harness validates the replays kept under research/ against. The schema is structural:
 * it does not repeat rule values such as the number of lots or the shop ids, so a replay recorded under an older
 * spec still validates; whether its moves are legal under the current spec is what `replayGame` checks.
 *
 * Changing the format: change this file, bump REPLAY_VERSION when old replays no longer parse, run
 * npm run replay-schema, then python3 scripts/verify_seams.py in the harness. Browser-safe: no Node API.
 */
import { z } from "zod";
import { vi } from "zod/locales";
import { PHASES } from "../rules/index.ts";

export const REPLAY_FORMAT = "chinatown-replay";
export const REPLAY_VERSION = 1;

const nonNeg = z.int().nonnegative();
const posInt = z.int().positive();
const seat = nonNeg.meta({ description: "Ghế, từ 0." });
const lot = posInt.meta({ description: "Số lô in trên bàn, từ 1." });
const year = posInt.meta({ description: "Năm của ván, từ 1." });
const shopId = z
  .string()
  .regex(/^[a-z][a-z0-9_]*$/)
  .meta({ description: "id loại cửa hàng trong rules.json, như photo hoặc tea_house." });

const transfer = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("lot"), lot, from: seat, to: seat }),
    z.strictObject({ kind: z.literal("tile"), shop: shopId, count: posInt, from: seat, to: seat }),
    z.strictObject({ kind: z.literal("money"), amount: posInt, from: seat, to: seat }),
  ])
  .meta({ description: "Một món đổi chủ: lô (trống hoặc có ô), ô trên tay, hoặc tiền." });

const snapshot = z
  .strictObject({
    money: z.array(nonNeg).meta({ description: "Tiền của từng ghế." }),
    owner: z.array(seat.nullable()).meta({ description: "Chủ của lô (chỉ số lot - 1), null khi chưa ai giữ." }),
    shop: z.array(shopId.nullable()).meta({ description: "Ô cửa hàng trên lô (chỉ số lot - 1), null khi trống." }),
    hands: z.array(z.array(shopId)).meta({ description: "Ô trên tay từng ghế, theo thứ tự loại trong rules.json." }),
    deck: nonNeg.meta({ description: "Số thẻ lô còn trong chồng." }),
    bag: nonNeg.meta({ description: "Số ô còn trong túi." }),
  })
  .meta({ description: "Trạng thái đầy đủ của bàn (cả phần ẩn với người chơi) lúc hết một pha." });

const dealEvent = z
  .strictObject({ type: z.literal("deal"), year, hands: z.array(z.array(lot)) })
  .meta({ description: "Chia thẻ lô: hands[k] là các thẻ ghế k nhận, theo thứ tự rút." });
const keepEvent = z
  .strictObject({ type: z.literal("keep"), year, seat, kept: z.array(lot) })
  .meta({ description: "Ghế giữ các thẻ này và đặt marker; thẻ còn lại quay về chồng, chồng được xáo lại." });
const drawEvent = z
  .strictObject({ type: z.literal("draw"), year, tiles: z.array(z.array(shopId)) })
  .meta({ description: "Rút ô từ túi: tiles[k] là các ô ghế k rút, theo thứ tự rút; ô rút ra lật công khai." });
const offerEvent = z
  .strictObject({
    type: z.literal("offer"),
    year,
    round: posInt,
    seat,
    transfers: z.array(transfer).min(1),
    responses: z.array(z.strictObject({ seat, accept: z.boolean() })),
    accepted: z.boolean(),
  })
  .meta({ description: "Ghế seat đưa offer nguyên khối; thực hiện khi mọi bên còn lại đồng ý." });
const passEvent = z
  .strictObject({ type: z.literal("pass"), year, round: posInt, seat })
  .meta({ description: "Ghế bỏ qua lượt giao dịch." });
const placeEvent = z
  .strictObject({
    type: z.literal("place"),
    year,
    seat,
    placements: z.array(z.strictObject({ lot, shop: shopId })),
  })
  .meta({ description: "Ghế đặt ô từ tay lên lô trống của mình." });
const incomeEvent = z
  .strictObject({
    type: z.literal("income"),
    year,
    shops: z.array(
      z.strictObject({
        owner: seat,
        shop: shopId,
        lots: z.array(lot).min(1),
        complete: nonNeg,
        remainder: nonNeg,
        income: nonNeg,
      }),
    ),
    totals: z.array(nonNeg),
  })
  .meta({ description: "Thu nhập: từng tiệm (tiệm vượt cỡ đã tách thành complete tiệm đủ cỡ và phần dư) và tổng mỗi ghế." });
const phaseEndEvent = z
  .strictObject({ type: z.literal("phase_end"), year, phase: z.enum(PHASES), state: snapshot })
  .meta({ description: "Hết một pha của năm; state là trạng thái bàn lúc đó." });

const event = z.discriminatedUnion("type", [
  dealEvent,
  keepEvent,
  drawEvent,
  offerEvent,
  passEvent,
  placeEvent,
  incomeEvent,
  phaseEndEvent,
]);

export const replaySchema = z
  .strictObject({
    format: z.literal(REPLAY_FORMAT),
    version: z.literal(REPLAY_VERSION),
    rules: z
      .strictObject({
        spec_version: posInt,
        fingerprint: z.string().regex(/^[0-9a-f]{14}$/),
      })
      .meta({ description: "Bản luật ván được chơi theo: spec_version và dấu vân tay của rules.json đã nạp." }),
    config: z
      .strictObject({
        players: posInt,
        seed: z.int().min(0).max(4294967295).meta({ description: "Seed của ván, số nguyên không dấu 32 bit." }),
        trade: z
          .strictObject({ max_rounds: posInt, max_parties: posInt })
          .meta({
            description:
              "Giao thức pha giao dịch: tối đa max_rounds vòng; mỗi vòng từng ghế lần lượt đưa một offer hoặc bỏ qua, " +
              "bắt đầu từ ghế (năm - 1) mod số người; pha dừng sớm khi mọi người bỏ qua liên tiếp. " +
              "Offer có từ 2 tới max_parties bên.",
          }),
      })
      .meta({ description: "Tham số dựng lại ván: cùng config, cùng luật và cùng quyết định cho cùng replay." }),
    seats: z.array(z.strictObject({ bot: z.string().min(1) })).min(1),
    events: z.array(event),
    result: z
      .strictObject({
        money: z.array(nonNeg),
        tiles_on_board: z.array(nonNeg),
        score: z.array(nonNeg),
        rank: z.array(posInt),
        winners: z.array(seat).min(1),
      })
      .meta({ description: "Kết quả: điểm là tiền cuối ván; hoà thì ai nhiều ô trên bàn hơn xếp trên." }),
  })
  .meta({
    title: "Chinatown replay",
    description:
      "Một ván Chinatown do chinatown-lab chơi: config và seed, các sự kiện ngẫu nhiên (chia thẻ, rút ô), mọi quyết " +
      "định của người chơi, thu nhập và trạng thái bàn sau mỗi pha, và kết quả. Đủ để phát lại bằng engine và vẽ lại " +
      "từng pha mà không cần engine.",
  });

export type Replay = z.output<typeof replaySchema>;
export type ReplayEvent = Replay["events"][number];
export type ReplaySnapshot = Extract<ReplayEvent, { type: "phase_end" }>["state"];
export type ReplayResult = Replay["result"];

/** A file that is not a replay of this format, with one line per problem. */
export class ReplayFormatError extends Error {
  readonly issues: readonly string[];

  constructor(source: string, issues: readonly string[]) {
    super(`${source} không phải replay hợp lệ:\n${issues.map((issue) => `  - ${issue}`).join("\n")}`);
    this.name = "ReplayFormatError";
    this.issues = issues;
  }
}

function formatPath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(gốc)";
  let out = "";
  for (const part of path) {
    if (typeof part === "number") out += `[${part}]`;
    else out += out === "" ? String(part) : `.${String(part)}`;
  }
  return out;
}

const errorMap = vi().localeError;

/**
 * Checks that `raw` (parsed JSON) has the replay shape, including that every per-seat list has one entry per
 * seat, and returns it with keys in schema order. Throws `ReplayFormatError` otherwise.
 */
export function parseReplay(raw: unknown, source = "replay"): Replay {
  const result = replaySchema.safeParse(raw, { error: errorMap });
  if (!result.success) {
    throw new ReplayFormatError(
      source,
      result.error.issues.map((issue) => `${formatPath(issue.path)}: ${issue.message}`),
    );
  }
  const replay = result.data;
  const n = replay.config.players;
  const issues: string[] = [];
  const perSeat = (path: string, length: number) => {
    if (length !== n) issues.push(`${path}: có ${length} phần tử nhưng config.players là ${n}`);
  };
  perSeat("seats", replay.seats.length);
  for (const key of ["money", "tiles_on_board", "score", "rank"] as const) perSeat(`result.${key}`, replay.result[key].length);
  replay.events.forEach((e, i) => {
    if (e.type === "deal") perSeat(`events[${i}].hands`, e.hands.length);
    else if (e.type === "draw") perSeat(`events[${i}].tiles`, e.tiles.length);
    else if (e.type === "income") perSeat(`events[${i}].totals`, e.totals.length);
    else if (e.type === "phase_end") {
      perSeat(`events[${i}].state.money`, e.state.money.length);
      perSeat(`events[${i}].state.hands`, e.state.hands.length);
    }
  });
  if (issues.length > 0) throw new ReplayFormatError(source, issues);
  return replay;
}

/** JSON Schema (draft 2020-12) of the replay format, as written to schemas/replay.schema.json. */
export function replayJsonSchema(): string {
  const schema = z.toJSONSchema(replaySchema, { target: "draft-2020-12" });
  return `${JSON.stringify(schema, null, 2)}\n`;
}
