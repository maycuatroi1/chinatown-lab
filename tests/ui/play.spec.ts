/**
 * npm run test:ui and test:artifact: the play mode (#choi) in Chromium, at desktop width and at 390 px.
 *
 * The test plays a whole game in the page with decisions written in advance (`scripted`), and the same game in
 * Node with the lab's play model: the engine, the bots and the seed make the two games the same as long as the
 * decisions are, so before each decision the test checks that the page asks what Node asks. On every offer the
 * human composes or receives, it computes the coach's numbers here straight from the valuation module (valueOffer,
 * offerW, transferValue, dealPricesOf, chainOf, coalitionW, opportunityScore) and checks the coach panel shows
 * them; at the end it checks the summary against the model's and opens the game in the replay viewer. This stands
 * in for a game played by hand.
 */
import { appUrl, expect, test, type Page, type TestInfo } from "./app.ts";
import { MONEY_UNIT, lotTradable, moneyPaidBy, partiesOf } from "../../src/engine/game.ts";
import type {
  Decision,
  DecisionRequest,
  LotTransfer,
  Observation,
  Offer,
  TileTransfer,
  Transfer,
} from "../../src/engine/types.ts";
import { numberText, shopName } from "../../src/ui/model/labels.ts";
import { opportunitiesOf, type Grade } from "../../src/ui/model/coach.ts";
import { PlaySession, type PlaySetup } from "../../src/ui/model/play.ts";
import {
  Rational,
  applyPlacements,
  chainOf,
  coalitionW,
  currentIncome,
  dealPricesOf,
  offerW,
  openingFor,
  opportunityScore,
  positionOf,
  remainingOf,
  seatPlan,
  transferValue,
  uniformWeights,
  valueOffer,
} from "../../src/valuation/index.ts";

const SETUP: PlaySetup = { players: 4, seed: 17, human: 1, bots: ["heuristic", "heuristic", "heuristic"] };
const unit = BigInt(MONEY_UNIT);
/** The grades as the page writes them. */
const GRADE_TEXT: Readonly<Record<Grade, string>> = { good: "tốt", fair: "ổn", bad: "thiệt" };

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const widths = await page.evaluate<[number, number]>("[document.documentElement.scrollWidth, window.innerWidth]");
  expect(widths[0], "trang không được cuộn ngang").toBeLessThanOrEqual(widths[1]);
}

/** No table of the page (coach, standings, deals) scrolls sideways inside its frame. */
async function tablesFit(page: Page): Promise<void> {
  const tables = await page
    .locator(".table-wrap")
    .evaluateAll((els) => els.map((el) => [el.scrollWidth, el.clientWidth] as const));
  for (const [scroll, client] of tables) expect(scroll, "bảng vừa khung, không cuộn ngang bên trong").toBeLessThanOrEqual(client);
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

// ----------------------------------------------------------------------------- the human's script

/** A chain through the human: another seat's tradable lot goes to a third seat, the human keeps the margin. */
function chainThrough(obs: Observation): Offer | null {
  for (const view of obs.lots) {
    if (view.owner === null || view.owner === obs.seat || !lotTradable(view.shop !== null)) continue;
    const last = Array.from({ length: obs.players }, (_, k) => k).find((k) => k !== obs.seat && k !== view.owner) as number;
    return {
      transfers: [
        { kind: "lot", lot: view.lot, from: view.owner, to: last },
        { kind: "money", amount: MONEY_UNIT, from: obs.seat, to: view.owner },
        { kind: "money", amount: 2 * MONEY_UNIT, from: last, to: obs.seat },
      ],
    };
  }
  return null;
}

/**
 * The decisions, written in advance as a function of the request: keep the first cards dealt; on the first trade
 * turn of a year offer the deal of largest G at the fair price rounded to a bill in the human's favour, or else, in
 * the first three years, a chain through the human; pass on later turns; accept an offer when its W is positive and
 * the human can pay; place the hand at best.
 */
function scripted(r: DecisionRequest): Decision {
  const obs = r.observation;
  switch (r.kind) {
    case "keep":
      return { kind: "keep", lots: [...r.dealt.slice(0, r.keep)].sort((a, b) => a - b) };
    case "trade": {
      if (r.round !== 1) return { kind: "trade", offer: null };
      const best = opportunitiesOf(obs)[0];
      if (best !== undefined) {
        const t = best.transfer;
        const step = best.prices.fair.div(MONEY_UNIT);
        const price = Number((best.role === "buyer" ? step.floor() : step.ceil()) * unit);
        if (best.role === "seller" || price <= obs.money) {
          const pay: Transfer = { kind: "money", amount: price, from: t.to, to: t.from };
          return { kind: "trade", offer: { transfers: price > 0 ? [t, pay] : [t] } };
        }
      }
      if (obs.year <= 3) return { kind: "trade", offer: chainThrough(obs) };
      return { kind: "trade", offer: null };
    }
    case "respond": {
      const w = offerW(positionOf(obs), r.offer, r.seat, uniformWeights(obs.players, r.seat));
      return { kind: "respond", accept: w.sign() > 0 && moneyPaidBy(r.offer, r.seat) <= obs.money };
    }
    case "place":
      return { kind: "place", placements: seatPlan(positionOf(obs), r.seat).placements };
  }
}

// ----------------------------------------------------------------------------- what the coach must show

/** The coach's numbers for `offer`, computed here from the valuation module. */
function expectedCoach(obs: Observation, offer: Offer) {
  const pos = positionOf(obs);
  const seat = obs.seat;
  const lambda = Rational.fraction(1, obs.players - 1);
  const valued = valueOffer(pos, offer);
  const w = offerW(pos, offer, seat, uniformWeights(obs.players, seat));
  const G = valued.surplus;
  const parties = partiesOf(offer);
  const goods = offer.transfers.filter((t): t is LotTransfer | TileTransfer => t.kind !== "money");
  let wFair = coalitionW(obs.players, parties.length, G).div(parties.length);
  let prices: Record<string, string> | null = null;
  if (parties.length === 2) {
    wFair = opportunityScore(G, lambda);
    const g = goods[0];
    if (goods.length === 1 && g !== undefined) {
      const item = g.kind === "lot" ? ({ kind: "lot", lot: g.lot } as const) : ({ kind: "tile", shop: g.shop } as const);
      const p = dealPricesOf(pos, item, g.from, g.to, { buyer: lambda, seller: lambda });
      prices = {
        "data-kind": "pair",
        "data-floor": p.floor.toString(),
        "data-ceiling": p.ceiling.toString(),
        "data-fair": p.fair.toString(),
        "data-opening": openingFor(p, g.to === seat ? "buyer" : "seller").toString(),
      };
    }
  } else {
    const g = goods[0];
    const money = offer.transfers.filter((t) => t.kind === "money");
    if (goods.length === 1 && g !== undefined && g.kind === "lot" && money.every((t) => !(partiesOf({ transfers: [t] }).includes(g.from) && partiesOf({ transfers: [t] }).includes(g.to)))) {
      const middle = parties.find((k) => k !== g.from && k !== g.to) as number;
      const chain = chainOf(pos, { kind: "lot", lot: g.lot }, g.from, middle, g.to, lambda);
      wFair = chain.totalW.div(3);
      prices = {
        "data-kind": "chain",
        "data-p1-floor": chain.p1MinIfBKnows.toString(),
        "data-p2-ceiling": chain.p2Max.toString(),
        "data-p1-equal": chain.p1Equal.toString(),
        "data-p2-equal": chain.p2Equal.toString(),
      };
    }
  }
  const grade: Grade = w.sign() <= 0 ? "bad" : w.ge(wFair) ? "good" : "fair";
  const items = goods.map((t) => transferValue(pos, t));
  return { R: remainingOf(pos), w, wFair, G, grade, items, prices };
}

/** Checks the coach panel against the valuation module. */
async function checkCoach(page: Page, obs: Observation, offer: Offer): Promise<string> {
  const exp = expectedCoach(obs, offer);
  const report = page.getByTestId("coach").getByTestId("coach-report");
  await expect(report).toHaveAttribute("data-w", exp.w.toString());
  await expect(report).toHaveAttribute("data-w-fair", exp.wFair.toString());
  await expect(report).toHaveAttribute("data-g", exp.G.toString());
  await expect(report).toHaveAttribute("data-r", String(exp.R));
  await expect(report).toHaveAttribute("data-grade", exp.grade);
  await expect(report.getByTestId("coach-w")).toHaveText(numberText(exp.w));
  await expect(report.getByTestId("coach-w-fair")).toHaveText(numberText(exp.wFair));
  await expect(report.getByTestId("coach-g")).toHaveText(numberText(exp.G));
  await expect(report.getByTestId("coach-grade")).toHaveText(GRADE_TEXT[exp.grade]);
  const rows = report.getByTestId("coach-item");
  await expect(rows).toHaveCount(exp.items.length);
  for (const [i, v] of exp.items.entries()) {
    await expect(rows.nth(i)).toHaveAttribute("data-loss", String(v.loss));
    await expect(rows.nth(i)).toHaveAttribute("data-gain", String(v.gain));
    await expect(rows.nth(i)).toHaveAttribute("data-item-g", String(v.G));
  }
  if (exp.prices !== null) {
    const prices = report.getByTestId("coach-prices");
    for (const [key, value] of Object.entries(exp.prices)) await expect(prices, key).toHaveAttribute(key, value);
  }
  return (exp.prices?.["data-kind"] as string | undefined) ?? "other";
}

// ----------------------------------------------------------------------------- driving the page

async function startGame(page: Page, setup: PlaySetup): Promise<void> {
  await page.goto(appUrl("#choi"));
  await expect(page.getByTestId("play-setup")).toBeVisible();
  await page.getByTestId("play-players").selectOption(String(setup.players));
  await page.getByTestId("play-seed").fill(String(setup.seed));
  await page.getByTestId("play-seat").selectOption(String(setup.human));
  let i = 0;
  for (let seat = 0; seat < setup.players; seat++) {
    if (seat === setup.human) continue;
    await page.getByTestId(`play-bot-${seat}`).selectOption(setup.bots[i++] as string);
  }
  await page.getByTestId("play-start").click();
}

/** Waits for the page to show `r` as the human's request number `turn`. */
async function expectRequest(page: Page, r: DecisionRequest, turn: number): Promise<void> {
  await expect(page.getByTestId("play")).toHaveAttribute("data-turn", String(turn));
  const status = page.getByTestId("play-status");
  await expect(status).toHaveAttribute("data-kind", r.kind);
  await expect(status).toHaveAttribute("data-year", String(r.observation.year));
  await expect(status).toHaveAttribute("data-round", "round" in r ? String(r.round) : "");
  await expect(page.getByTestId("my-money")).toHaveText(`$${r.observation.money}k`);
}

async function addTransfer(page: Page, t: Transfer, viaBoard: boolean): Promise<void> {
  if (t.kind === "lot" && viaBoard) {
    // Clicking the lot fills the form with it and its owner as the giver.
    await page.locator(`[data-testid="board"] g.lot[data-lot="${t.lot}"]`).click();
    await expect(page.getByTestId("draft-kind")).toHaveValue("lot");
    await expect(page.getByTestId("draft-from")).toHaveValue(String(t.from));
    await expect(page.getByTestId("draft-lot")).toHaveValue(String(t.lot));
    await page.getByTestId("draft-to").selectOption(String(t.to));
  } else {
    await page.getByTestId("draft-from").selectOption(String(t.from));
    await page.getByTestId("draft-to").selectOption(String(t.to));
    await page.getByTestId("draft-kind").selectOption(t.kind);
    if (t.kind === "lot") await page.getByTestId("draft-lot").selectOption(String(t.lot));
    if (t.kind === "tile") {
      await page.getByTestId("draft-shop").selectOption(t.shop);
      await expect(page.getByTestId("composer").locator(".label-with-icon").getByRole("img")).toHaveAccessibleName(
        shopName(t.shop),
      );
      await page.getByTestId("draft-count").fill(String(t.count));
    }
    if (t.kind === "money") await page.getByTestId("draft-amount").fill(String(t.amount));
  }
  await page.getByTestId("draft-add").click();
}

test("chơi trọn một ván với quyết định soạn sẵn; huấn luyện viên khớp mô-đun định giá; tổng kết và replay", async ({
  page,
}, testInfo) => {
  test.setTimeout(300_000);
  const errors = watchErrors(page);
  const node = new PlaySession(SETUP);
  await startGame(page, SETUP);

  let turn = 1;
  let years = 0;
  const coached: string[] = [];
  let shotTaken = false;
  for (let r = node.request; r !== null; r = node.request) {
    await expectRequest(page, r, turn);
    const decision = scripted(r);
    const obs = r.observation;
    switch (r.kind) {
      case "keep": {
        const lots = decision.kind === "keep" ? decision.lots : [];
        for (const [i, lot] of lots.entries()) {
          // The first year picks one card on the board, the others with the card buttons.
          if (obs.year === 1 && i === 0) await page.locator(`[data-testid="board"] g.lot[data-lot="${lot}"]`).click();
          else await page.locator(`[data-keep-lot="${lot}"]`).click();
          await expect(page.locator(`[data-keep-lot="${lot}"]`)).toHaveAttribute("aria-pressed", "true");
        }
        await page.getByTestId("keep-submit").click();
        break;
      }
      case "trade": {
        const offer = decision.kind === "trade" ? decision.offer : null;
        if (offer === null) {
          await page.getByTestId("trade-pass").click();
          break;
        }
        await expect(page.getByTestId("coach-empty")).toBeVisible();
        for (const [i, t] of offer.transfers.entries()) await addTransfer(page, t, i === 0);
        await expect(page.getByTestId("draft-item")).toHaveCount(offer.transfers.length);
        coached.push(`đề nghị ${await checkCoach(page, obs, offer)}`);
        await tablesFit(page);
        if (!shotTaken) {
          await noHorizontalScroll(page);
          await shot(page, testInfo, "choi-huan-luyen-vien");
          shotTaken = true;
        }
        await page.getByTestId("offer-send").click();
        break;
      }
      case "respond": {
        await expect(page.getByTestId("respond-panel")).toHaveAttribute("data-offer", JSON.stringify(r.offer.transfers));
        await expect(page.getByTestId("respond-panel")).toHaveAttribute("data-proposer", String(r.proposer));
        coached.push(`nhận ${await checkCoach(page, obs, r.offer)}`);
        await tablesFit(page);
        const accept = decision.kind === "respond" && decision.accept;
        await page.getByTestId(accept ? "respond-accept" : "respond-reject").click();
        break;
      }
      case "place": {
        const placements = decision.kind === "place" ? decision.placements : [];
        if (obs.year % 2 === 1) {
          await page.getByTestId("place-best").click();
        } else {
          for (const p of placements) await page.getByTestId(`place-lot-${p.lot}`).selectOption(p.shop);
        }
        const pos = positionOf(obs);
        const income = page.getByTestId("place-income");
        await expect(income).toHaveAttribute("data-yours", String(currentIncome(applyPlacements(pos, obs.seat, placements), obs.seat)));
        await expect(income).toHaveAttribute("data-best", String(seatPlan(pos, obs.seat).income));
        await expect(income).toHaveAttribute("data-now", String(currentIncome(pos, obs.seat)));
        await page.getByTestId("place-submit").click();
        years++;
        break;
      }
    }
    node.submit(decision);
    turn++;
    await expect(page.getByTestId("play-error")).toHaveCount(0);
  }
  expect(years).toBe(6);
  expect(coached.length, `offer đã kiểm: ${coached.join(", ")}`).toBeGreaterThanOrEqual(3);
  expect(coached.some((c) => c.startsWith("đề nghị"))).toBe(true);

  // The summary: standings, every coached offer against the fair split, the missed deal of every year.
  const summary = node.summary();
  await expect(page.getByTestId("play-summary")).toBeVisible();
  const score = page.getByTestId("summary-score");
  await expect(score).toHaveAttribute("data-score", String(summary.result.score[SETUP.human]));
  await expect(score).toHaveAttribute("data-rank", String(summary.result.rank[SETUP.human]));
  await expect(page.getByTestId("result").getByTestId(`score-${SETUP.human}`)).toHaveAttribute(
    "data-value",
    String(summary.result.score[SETUP.human]),
  );
  const rows = page.getByTestId("deal-row");
  await expect(rows).toHaveCount(summary.offers.length);
  const ordered = [...summary.deals, ...summary.offers.filter((o) => !o.accepted)];
  for (const [i, d] of ordered.entries()) {
    await expect(rows.nth(i)).toHaveAttribute("data-index", String(d.index));
    await expect(rows.nth(i)).toHaveAttribute("data-accepted", String(d.accepted));
    await expect(rows.nth(i)).toHaveAttribute("data-w", d.report.w.toString());
    await expect(rows.nth(i)).toHaveAttribute("data-w-fair", d.report.wFair.toString());
  }
  if (summary.deals.length > 0) {
    await expect(page.getByTestId("deal-total")).toHaveAttribute("data-w", summary.totals.w.toString());
    await expect(page.getByTestId("deal-total")).toHaveAttribute("data-w-fair", summary.totals.wFair.toString());
  }
  const missed = page.getByTestId("missed-year");
  await expect(missed).toHaveCount(summary.years.length);
  for (const [i, y] of summary.years.entries()) {
    await expect(missed.nth(i)).toHaveAttribute("data-year", String(y.year));
    await expect(missed.nth(i)).toHaveAttribute("data-found", String(y.found));
    await expect(missed.nth(i)).toHaveAttribute("data-g", y.missed === null ? "" : String(y.missed.G));
  }
  await noHorizontalScroll(page);
  await tablesFit(page);
  await shot(page, testInfo, "choi-tong-ket");

  // The played game opens in the visualizer, which plays it back through the engine.
  await page.getByTestId("play-open-replay").click();
  await expect(page).toHaveURL(/#xem$/);
  await expect(page.getByTestId("check-ok")).toBeVisible();
  await page.keyboard.press("End");
  const viewer = page.locator(".layout");
  await expect(viewer.getByTestId(`score-${SETUP.human}`)).toHaveAttribute("data-value", String(summary.result.score[SETUP.human]));
  // Back in play mode the summary is still there.
  await page.getByTestId("mode-play").click();
  await expect(page.getByTestId("play-summary")).toBeVisible();
  expect(errors).toEqual([]);
});

test("offer bất hợp lệ bị engine từ chối mà ván vẫn chờ; ẩn tiền người khác; giữ ván khi đổi chế độ; localStorage bị chặn", async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("localStorage bị chặn", "SecurityError");
      },
    });
  });
  const setup: PlaySetup = { players: 3, seed: 4, human: 0, bots: ["random", "heuristic"] };
  const node = new PlaySession(setup);
  await startGame(page, setup);
  let turn = 1;
  // Play to the first trade turn of the human.
  for (let r = node.request; r !== null && r.kind !== "trade"; r = node.request) {
    await expectRequest(page, r, turn);
    if (r.kind === "keep") {
      for (const lot of r.dealt.slice(0, r.keep)) await page.locator(`[data-keep-lot="${lot}"]`).click();
      await page.getByTestId("keep-submit").click();
      node.submit({ kind: "keep", lots: [...r.dealt.slice(0, r.keep)].sort((a, b) => a - b) });
    } else if (r.kind === "respond") {
      await page.getByTestId("respond-reject").click();
      node.submit({ kind: "respond", accept: false });
    } else {
      await page.getByTestId("place-submit").click();
      node.submit({ kind: "place", placements: [] });
    }
    turn++;
  }
  const r = node.request as DecisionRequest;
  await expectRequest(page, r, turn);
  const obs = r.observation;

  // Money is secret by the spec: the others' money is hidden until asked for, then shown as the public history gives it.
  for (let seat = 0; seat < setup.players; seat++) {
    const cell = page.getByTestId(`play-money-${seat}`);
    if (seat === setup.human) await expect(cell).toHaveAttribute("data-value", String(obs.money));
    else await expect(cell).toHaveText("?");
  }
  await page.getByTestId("play-toggle-money").click();
  await expect(page.getByTestId(`play-money-1`)).not.toHaveText("?");

  // Hands are public: every seat's tiles show as chips with the icon of the type, named after it.
  for (let seat = 0; seat < setup.players; seat++) {
    const held = Object.entries(obs.hands[seat] ?? {}).filter(([, n]) => n > 0);
    const card = page.locator(`[data-testid="play-seats"] li[data-seat="${seat}"]`);
    await expect(card.locator(".shop-chip")).toHaveCount(held.length);
    for (const [shop, n] of held) {
      const chip = card.locator(`.shop-chip[data-shop="${shop}"]`);
      await expect(chip).toHaveAttribute("data-count", String(n));
      await expect(chip.getByRole("img")).toHaveAccessibleName(shopName(shop));
    }
  }

  // Paying more than the human has: the coach says so, the engine refuses it, and the same turn waits.
  const other = obs.lots.find((l) => l.owner !== null && l.owner !== setup.human) as { lot: number; owner: number };
  await addTransfer(page, { kind: "lot", lot: other.lot, from: other.owner, to: setup.human }, false);
  await addTransfer(page, { kind: "money", amount: obs.money + MONEY_UNIT, from: setup.human, to: other.owner }, false);
  await expect(page.getByTestId("coach-cannot-pay")).toBeVisible();
  await page.getByTestId("offer-send").click();
  await expect(page.getByTestId("play-error")).toContainText("Engine từ chối");
  turn++;
  await expectRequest(page, r, turn);

  // A look at the replay viewer keeps the game.
  await page.getByTestId("mode-replay").click();
  await expect(page.getByTestId("sim-form")).toBeVisible();
  await expect(page.getByTestId("play")).toBeHidden();
  await page.getByTestId("mode-play").click();
  await expectRequest(page, r, turn);
  await page.getByTestId("draft-clear").click();
  await page.getByTestId("trade-pass").click();
  node.submit({ kind: "trade", offer: null });
  turn++;
  await expectRequest(page, node.request as DecisionRequest, turn);
  await page.emulateMedia({ colorScheme: "dark" });
  await noHorizontalScroll(page);
  expect(errors).toEqual([]);
});
