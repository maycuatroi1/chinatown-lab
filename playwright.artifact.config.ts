/**
 * npm run test:artifact: the specs of tests/ui on dist/chinatown.html opened from disk (file://), with no server,
 * at desktop width and at 390 px, and with every request outside the file aborted and failing the test
 * (tests/ui/app.ts). npm run test:artifact builds the file first with npm run build:artifact.
 */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineConfig } from "@playwright/test";
import ui from "./playwright.config.ts";

const ARTIFACT = fileURLToPath(new URL("./dist/chinatown.html", import.meta.url));
if (!existsSync(ARTIFACT)) throw new Error(`thiếu ${ARTIFACT}: chạy npm run build:artifact trước`);

export default defineConfig({
  testDir: ui.testDir,
  outputDir: "test-results/artifact",
  fullyParallel: ui.fullyParallel,
  forbidOnly: ui.forbidOnly,
  retries: ui.retries,
  reporter: ui.reporter,
  use: { ...ui.use, baseURL: pathToFileURL(ARTIFACT).href },
  projects: ui.projects,
});
