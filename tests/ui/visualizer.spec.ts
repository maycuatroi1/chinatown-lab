/**
 * npm run test:ui and test:artifact: the visualizer in Chromium, at desktop width and at 390 px.
 *
 * The expected values come from the committed replay fixture and from rules/rules.json read as plain JSON, so
 * these tests do not run the lab's code in Node: what they check is what the page shows.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appUrl, expect, test, type Page, type TestInfo } from "./app.ts";

interface Snapshot {
  money: number[];
  owner: (number | null)[];
  shop: (string | null)[];
}
interface ReplayFile {
  config: { players: number; seed: number };
  events: ({ type: string; year?: number; phase?: string; state?: Snapshot } & Record<string, unknown>)[];
  result: { money: number[]; score: number[]; rank: number[]; winners: number[] };
}
interface RulesFile {
  phases: string[];
  years: { count: number };
  starting_money: number;
  board: { districts: { id: number; grid: number[][] }[] };
}

const FIXTURE_PATH = fileURLToPath(new URL("../fixtures/4p-seed7.replay.json", import.meta.url));
const FIXTURE_TEXT = readFileSync(FIXTURE_PATH, "utf8");
const FIXTURE = JSON.parse(FIXTURE_TEXT) as ReplayFile;
const RULES = JSON.parse(readFileSync(new URL("../../rules/rules.json", import.meta.url), "utf8")) as RulesFile;
const LOT_COUNT = RULES.board.districts.reduce((n, d) => n + d.grid.flat().filter((v) => v !== 0).length, 0);
const SNAPSHOTS = FIXTURE.events.filter((e) => e.type === "phase_end");

const money = (amount: number) => `$${amount}k`;

/** Fails the test on any console error or uncaught exception of the page. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function loadFixture(page: Page): Promise<void> {
  await page.goto(appUrl());
  await expect(page.getByRole("heading", { name: "Chinatown Lab" })).toBeVisible();
  await page.getByTestId("file-input").setInputFiles(FIXTURE_PATH);
  await expect(page.getByTestId("check-ok")).toBeVisible();
  await expect(page.getByTestId("frame-label")).toHaveAttribute("data-phase", "start");
}

/** Owner of every lot as the board draws it, by lot number ("" for no owner). */
async function boardOwners(page: Page): Promise<string[]> {
  const pairs = await page
    .locator("[data-lot]")
    .evaluateAll((els) => els.map((el) => [Number(el.getAttribute("data-lot")), el.getAttribute("data-owner") ?? ""] as const));
  const owners = new Array<string>(LOT_COUNT).fill("?");
  for (const [lot, owner] of pairs) owners[lot - 1] = owner;
  return owners;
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

test("nạp replay từ file, tua qua mọi pha tới cuối, bàn, tiền và điểm cuối khớp replay", async ({ page }, testInfo) => {
  const errors = watchErrors(page);
  await loadFixture(page);

  await expect(page.locator("[data-district]")).toHaveCount(RULES.board.districts.length);
  await expect(page.locator("[data-lot]")).toHaveCount(LOT_COUNT);
  await page.getByTestId("toggle-money").click();
  for (let seat = 0; seat < FIXTURE.config.players; seat++) {
    await expect(page.getByTestId(`money-${seat}`)).toHaveText(money(RULES.starting_money));
  }

  const label = page.getByTestId("frame-label");
  let frame = 0;
  for (let year = 1; year <= RULES.years.count; year++) {
    for (const phase of RULES.phases) {
      await page.getByTestId("next").click();
      frame++;
      await expect(label).toHaveAttribute("data-index", String(frame));
      await expect(label).toHaveAttribute("data-year", String(year));
      await expect(label).toHaveAttribute("data-phase", phase);
      const state = SNAPSHOTS[frame - 1]?.state as Snapshot;
      expect(await boardOwners(page), `chủ các lô ở năm ${year}, pha ${phase}`).toEqual(
        state.owner.map((o) => (o === null ? "" : String(o))),
      );
      for (let seat = 0; seat < FIXTURE.config.players; seat++) {
        await expect(page.getByTestId(`money-${seat}`)).toHaveAttribute("data-value", String(state.money[seat]));
      }
      if (year === 3 && phase === "place_shop_tiles") {
        await noHorizontalScroll(page);
        await shot(page, testInfo, "giua-van");
      }
    }
  }
  expect(frame).toBe(SNAPSHOTS.length);
  await expect(page.getByTestId("next")).toBeDisabled();
  await expect(page.getByTestId("last")).toBeDisabled();

  const result = page.getByTestId("result");
  await expect(result).toBeVisible();
  for (let seat = 0; seat < FIXTURE.config.players; seat++) {
    const score = FIXTURE.result.score[seat] as number;
    await expect(page.getByTestId(`score-${seat}`)).toHaveAttribute("data-value", String(score));
    await expect(page.getByTestId(`score-${seat}`)).toHaveText(money(score));
    await expect(page.getByTestId(`money-${seat}`)).toHaveText(money(FIXTURE.result.money[seat] as number));
  }
  await expect(result).toContainText(`Ghế ${FIXTURE.result.winners[0]} thắng`);
  await noHorizontalScroll(page);
  await shot(page, testInfo, "cuoi-van");
  expect(errors).toEqual([]);
});

test("mô phỏng từ seed trong trình duyệt ra đúng replay mà npm run sim ghi", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(appUrl());
  await page.getByTestId("sim-players").selectOption(String(FIXTURE.config.players));
  await page.getByTestId("sim-seed").fill(String(FIXTURE.config.seed));
  await page.getByTestId("sim-bots").fill("random");
  await page.getByTestId("simulate").click();
  await expect(page.getByTestId("check-ok")).toBeVisible();

  await page.getByTestId("last").click();
  for (let seat = 0; seat < FIXTURE.config.players; seat++) {
    await expect(page.getByTestId(`score-${seat}`)).toHaveAttribute("data-value", String(FIXTURE.result.score[seat]));
  }
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("save-replay").click()]);
  expect(download.suggestedFilename()).toBe(`${FIXTURE.config.players}p-seed${FIXTURE.config.seed}.replay.json`);
  const saved = await download.path();
  expect(readFileSync(saved, "utf8"), "replay lưu từ trình duyệt trùng byte với fixture").toBe(FIXTURE_TEXT);
  expect(errors).toEqual([]);
});

test("tua theo năm, theo phím, theo chip và tự chạy; ẩn hiện tiền người khác", async ({ page }) => {
  const errors = watchErrors(page);
  await loadFixture(page);
  const label = page.getByTestId("frame-label");
  const phases = RULES.phases.length;

  await page.getByTestId("next-year").click();
  await expect(label).toHaveAttribute("data-year", "1");
  await expect(label).toHaveAttribute("data-phase", RULES.phases[0] as string);
  await page.getByTestId("next").click();
  await page.getByTestId("next-year").click();
  await expect(label).toHaveAttribute("data-year", "2");
  await expect(label).toHaveAttribute("data-phase", RULES.phases[1] as string);
  await page.getByTestId("prev-year").click();
  await expect(label).toHaveAttribute("data-index", "2");

  await page.keyboard.press("End");
  await expect(label).toHaveAttribute("data-index", String(SNAPSHOTS.length));
  await page.keyboard.press("Home");
  await expect(label).toHaveAttribute("data-index", "0");
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(label).toHaveAttribute("data-index", String(1 + phases));
  await page.keyboard.press("ArrowRight");
  await expect(label).toHaveAttribute("data-index", String(2 + phases));

  await page.getByRole("group", { name: "Chọn năm" }).getByRole("button", { name: "1968" }).click();
  await expect(label).toHaveAttribute("data-year", "4");
  await page.getByRole("group", { name: "Chọn pha trong năm" }).getByRole("button", { name: "Thu nhập" }).click();
  await expect(label).toHaveAttribute("data-phase", "earn_income");
  const at = Number(await label.getAttribute("data-index"));
  await page.getByTestId("play").click();
  await expect(label).toHaveAttribute("data-index", String(at + 1), { timeout: 3000 });
  await page.getByTestId("play").click();
  await expect(page.getByTestId("play")).toHaveAttribute("aria-pressed", "false");
  await page.waitForTimeout(1200);
  await expect(label, "dừng tự chạy thì không tua nữa").toHaveAttribute("data-index", String(at + 1));
  await page.getByTestId("prev").click();

  await page.getByTestId("tab-income").click();
  await expect(page.getByTestId("shop-table")).toBeVisible();
  await expect(page.getByTestId("income-by-year").locator("thead th")).toHaveCount(FIXTURE.config.players + 1);
  await expect(page.getByTestId("income-by-year").locator("tbody tr")).toHaveCount(4 + 1);
  await page.getByTestId("tab-trades").click();
  await expect(page.getByTestId("trade-list")).toBeVisible();

  // Money is secret by the spec: only the seat watched from shows its money until the toggle.
  await expect(page.getByTestId("money-1")).toHaveText("?");
  await expect(page.getByTestId("money-0")).not.toHaveText("?");
  await page.getByTestId("perspective").selectOption("2");
  await expect(page.getByTestId("money-0")).toHaveText("?");
  await expect(page.getByTestId("money-2")).not.toHaveText("?");
  await page.getByTestId("toggle-money").click();
  await expect(page.getByTestId("money-0")).not.toHaveText("?");
  await expect(page.getByTestId("toggle-money")).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("theo theme tối của hệ thống; trang và bảng không cuộn ngang", async ({ page }) => {
  const errors = watchErrors(page);
  await page.emulateMedia({ colorScheme: "light" });
  await loadFixture(page);
  const background = () => page.evaluate<string>("getComputedStyle(document.body).backgroundColor");
  const light = await background();
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await background();
  expect(dark).not.toBe(light);
  await page.getByTestId("last").click();
  await page.getByTestId("tab-income").click();
  await noHorizontalScroll(page);
  const tables = await page
    .locator(".table-wrap")
    .evaluateAll((els) => els.map((el) => [el.scrollWidth, el.clientWidth] as const));
  for (const [scroll, client] of tables) expect(scroll, "bảng vừa khung, không cuộn ngang bên trong").toBeLessThanOrEqual(client);
  expect(errors).toEqual([]);
});

test("file không phải replay thì báo lỗi, không vỡ trang", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(appUrl());
  await page.getByTestId("file-input").setInputFiles({ name: "hong.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.getByTestId("load-error")).toContainText("hong.json");
  await page.getByTestId("file-input").setInputFiles({ name: "rac.json", mimeType: "application/json", buffer: Buffer.from("không phải json") });
  await expect(page.getByTestId("load-error")).toContainText("không phải JSON");
  await expect(page.getByRole("heading", { name: "Chinatown Lab" })).toBeVisible();
  expect(errors).toEqual([]);
});
