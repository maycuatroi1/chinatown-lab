/**
 * npm run test:ui and test:artifact: the exercises (#bai-tap) in Chromium, at desktop width and at 390 px.
 *
 * Unlike visualizer.spec.ts, these tests run the lab's drill model in Node: the page shows the seed and kind of
 * each question, the test builds the same drill with `generateDrill` and the same Leitner schedule with
 * `nextQuestion` and `recordAnswer`, answers from that, and checks that the page grades, explains and schedules
 * exactly as the model and the valuation module say. A round of ten questions stands in for doing ten by hand.
 */
import { appUrl, expect, test, type Page, type TestInfo } from "./app.ts";
import { SHOP_IDS } from "../../src/engine/board.ts";
import { answerText, drillShop, generateDrill, numberText, type Drill } from "../../src/ui/model/drill.ts";
import { shopName } from "../../src/ui/model/labels.ts";
import { freshProgress, nextQuestion, recordAnswer, withBase, type DrillProgress } from "../../src/ui/model/leitner.ts";

const ROUND = 10;
/** Questions of the round answered wrong on purpose, by index. */
const WRONG = new Set([0, 4]);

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

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** Opens the exercises and starts a round from `seed`. */
async function openDrills(page: Page, seed: number): Promise<void> {
  await page.goto(appUrl("#bai-tap"));
  await expect(page.getByTestId("drills")).toBeVisible();
  await page.getByTestId("drill-seed").fill(String(seed));
  await page.getByTestId("drill-seed-apply").click();
  await expect(page.getByTestId("drill")).toHaveAttribute("data-state", "asking");
}

/** The drill the page shows, built again in Node from the seed and kind it shows. */
async function shownDrill(page: Page): Promise<Drill> {
  const card = page.getByTestId("drill");
  await expect(card).toHaveAttribute("data-state", "asking");
  const kind = (await card.getAttribute("data-kind")) as Drill["kind"];
  const seed = Number(await card.getAttribute("data-seed"));
  const drill = generateDrill(seed, kind);
  await expect(page.getByTestId("drill-prompt")).toHaveText(drill.prompt);
  await expect(page.getByTestId("drill-context")).toHaveText(drill.context);
  await expectDrillShops(page, drill);
  return drill;
}

/** The tile type the drill asks about and every hand are shown with the icons of the types, named after them. */
async function expectDrillShops(page: Page, drill: Drill): Promise<void> {
  const asked = drillShop(drill.task);
  const tag = page.getByTestId("drill-shop");
  if (asked === null) await expect(tag).toHaveCount(0);
  else {
    await expect(tag).toHaveAttribute("data-shop", asked);
    await expect(tag.getByRole("img")).toHaveAccessibleName(shopName(asked));
  }
  const hands = page.getByTestId("drill-hands").locator(":scope > li");
  await expect(hands).toHaveCount(drill.position.hands.length);
  for (const [seat, hand] of drill.position.hands.entries()) {
    const held = SHOP_IDS.flatMap((shop, t) => ((hand[t] ?? 0) > 0 ? [{ shop, count: hand[t] as number }] : []));
    const chips = hands.nth(seat).locator(".shop-chip");
    await expect(chips).toHaveCount(held.length);
    for (const [i, h] of held.entries()) {
      await expect(chips.nth(i)).toHaveAttribute("data-shop", h.shop);
      await expect(chips.nth(i)).toHaveAttribute("data-count", String(h.count));
      await expect(chips.nth(i).getByRole("img")).toHaveAccessibleName(shopName(h.shop));
    }
  }
}

/** Text that answers `drill` right, written a few ways, or wrong. */
function answerFor(drill: Drill, right: boolean, i: number): string {
  const answer = drill.answer;
  if (answer.type === "lot") {
    const lot = right ? answer.lots[0] : answer.choices.find((l) => !answer.lots.includes(l));
    return String(lot);
  }
  const v = answer.value;
  if (!right) return v.add(answer.tolerance).add(7).toString();
  if (v.isInteger()) return v.toString();
  // A fraction: exactly, or as a decimal with a comma, which is within half a thousand.
  return i % 2 === 0 ? v.toString() : v.toNumber().toFixed(1).replace(".", ",");
}

async function answer(page: Page, drill: Drill, text: string): Promise<void> {
  if (drill.answer.type === "lot") {
    // Pick the lot on the board; the matching choice button follows.
    await page.locator(`[data-testid="board"] g.lot[data-lot="${text}"]`).click();
    await expect(page.locator(`[data-lot-choice="${text}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("drill-submit").click();
  } else {
    await page.getByTestId("drill-input").fill(text);
    await page.getByTestId("drill-input").press("Enter");
  }
}

test("một lượt 10 câu: chấm và giải theo mô-đun định giá, bấm giờ, hộp Leitner, tiến độ còn sau khi tải lại", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const seed = 2026;
  await openDrills(page, seed);
  let model: DrillProgress = withBase(freshProgress(0), seed);
  let retried = false;

  for (let i = 0; i < ROUND; i++) {
    const expected = nextQuestion(model);
    const card = page.getByTestId("drill");
    await expect(card).toHaveAttribute("data-kind", expected.kind);
    await expect(card).toHaveAttribute("data-seed", String(expected.seed));
    await expect(card).toHaveAttribute("data-retry", String(expected.retry));
    if (expected.retry) retried = true;
    const drill = await shownDrill(page);
    await expect(page.getByRole("heading", { name: new RegExp(`^Câu ${i + 1}/${ROUND}`) })).toBeVisible();

    // The clock runs while the question is open.
    const timer = page.getByTestId("drill-timer");
    await expect(timer).not.toHaveText("0,0 s");
    const right = !WRONG.has(i);
    await answer(page, drill, answerFor(drill, right, i));

    const verdict = page.getByTestId("drill-verdict");
    await expect(verdict).toHaveAttribute("data-correct", String(right));
    await expect(page.getByTestId("drill-answer")).toHaveText(answerText(drill));
    const steps = page.getByTestId("drill-steps").locator("li");
    await expect(steps).toHaveCount(drill.steps.length);
    await expect(steps.last()).toHaveText(drill.steps.at(-1) as string);
    if (drill.answer.type === "number") await expect(steps.last()).toContainText(numberText(drill.answer.value));
    const shown = await timer.textContent();
    await page.waitForTimeout(250);
    await expect(timer, "đồng hồ dừng khi đã trả lời").toHaveText(shown as string);

    model = recordAnswer(model, expected, right, 1);
    if (i === 3) {
      await noHorizontalScroll(page);
      await shot(page, testInfo, "bai-tap-loi-giai");
    }
    await page.getByTestId("drill-next").click();
  }
  expect(retried, "câu sai đầu lượt được hỏi lại trong lượt").toBe(true);

  const summary = page.getByTestId("round-score");
  await expect(summary).toHaveAttribute("data-correct", String(ROUND - WRONG.size));
  await expect(summary).toHaveAttribute("data-answered", String(ROUND));
  const totals = page.getByTestId("drill-totals");
  await expect(totals).toHaveAttribute("data-answered", String(ROUND));
  await expect(totals).toHaveAttribute("data-correct", String(ROUND - WRONG.size));

  const checkBoxes = async () => {
    for (const [kind, card] of Object.entries(model.cards)) {
      const row = page.getByTestId("kind-table").locator(`tr[data-kind="${kind}"]`);
      await expect(row.locator("td").first(), `hộp của ${kind}`).toHaveText(String(card.box));
      const stat = model.stats[kind as Drill["kind"]];
      await expect(row.locator("td").nth(1)).toHaveText(`${stat.correct}/${stat.answered}`);
      const stats = model.stats[kind as Drill["kind"]];
      await expect(row).toHaveAttribute("data-answered", String(stats.answered));
      await expect(row).toHaveAttribute("data-correct", String(stats.correct));
      await expect(page.getByTestId(`box-${card.box}`).locator(`[data-kind="${kind}"]`)).toBeVisible();
    }
  };
  await checkBoxes();
  await expect(page.getByTestId("storage-ok")).toBeVisible();
  await noHorizontalScroll(page);
  const tables = await page
    .locator(".drills .table-wrap")
    .evaluateAll((els) => els.map((el) => [el.scrollWidth, el.clientWidth] as const));
  for (const [scroll, client] of tables) expect(scroll, "bảng vừa khung, không cuộn ngang bên trong").toBeLessThanOrEqual(client);
  await shot(page, testInfo, "bai-tap-het-luot");

  // Progress is kept in localStorage: after a reload the boxes, the counts and the next question are the same.
  await page.reload();
  await expect(page.getByTestId("drills")).toBeVisible();
  await expect(page.getByTestId("drill-totals")).toHaveAttribute("data-answered", String(ROUND));
  await checkBoxes();
  const next = nextQuestion(model);
  await expect(page.getByTestId("drill")).toHaveAttribute("data-kind", next.kind);
  await expect(page.getByTestId("drill")).toHaveAttribute("data-seed", String(next.seed));
  expect(errors).toEqual([]);
});

test("vẫn chạy khi trình duyệt chặn localStorage", async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("localStorage bị chặn", "SecurityError");
      },
    });
  });
  await openDrills(page, 11);
  await expect(page.getByTestId("storage-warning")).toBeVisible();
  for (let i = 0; i < 3; i++) {
    const drill = await shownDrill(page);
    await answer(page, drill, answerFor(drill, true, i));
    await expect(page.getByTestId("drill-verdict")).toHaveAttribute("data-correct", "true");
    await page.getByTestId("drill-next").click();
  }
  await expect(page.getByTestId("drill-totals")).toHaveAttribute("data-answered", "3");
  // The replay viewer keeps working too: its preferences go through the same kind of guard.
  await page.getByTestId("mode-replay").click();
  await expect(page.getByTestId("sim-form")).toBeVisible();
  expect(errors).toEqual([]);
});

test("chuyển giữa xem replay và bài tập giữ nguyên câu đang làm; seed sai thì báo lỗi", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(appUrl());
  await expect(page.getByTestId("sim-form")).toBeVisible();
  await expect(page.getByTestId("mode-replay")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("mode-drills").click();
  await expect(page).toHaveURL(/#bai-tap$/);
  await expect(page.getByTestId("drills")).toBeVisible();
  await expect(page.getByTestId("sim-form")).toHaveCount(0);

  const drill = await shownDrill(page);
  await answer(page, drill, answerFor(drill, true, 0));
  await expect(page.getByTestId("drill-verdict")).toHaveAttribute("data-correct", "true");
  await page.getByTestId("mode-replay").click();
  await expect(page.getByTestId("drills")).toBeHidden();
  await expect(page.getByTestId("sim-form")).toBeVisible();
  await page.getByTestId("mode-drills").click();
  await expect(page.getByTestId("drill-verdict")).toHaveAttribute("data-correct", "true");
  await expect(page.getByTestId("drill")).toHaveAttribute("data-seed", String(drill.seed));

  // Letters are stopped by the field's pattern; a number past 2^32 - 1 gets the page's message.
  await page.getByTestId("drill-seed").fill("4294967296");
  await page.getByTestId("drill-seed-apply").click();
  await expect(page.getByTestId("drill-seed-error")).toBeVisible();
  await expect(page.getByTestId("drill")).toHaveAttribute("data-seed", String(drill.seed));
  await page.getByTestId("drill-next").click();
  // A number answer that is not a number is refused without grading.
  const second = await shownDrill(page);
  if (second.answer.type === "number") {
    await page.getByTestId("drill-input").fill("không biết");
    await page.getByTestId("drill-input").press("Enter");
    await expect(page.getByTestId("drill-message")).toBeVisible();
    await expect(page.getByTestId("drill")).toHaveAttribute("data-state", "asking");
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await noHorizontalScroll(page);
  expect(errors).toEqual([]);
});
