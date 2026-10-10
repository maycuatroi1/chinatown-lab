/**
 * Shared by the specs of tests/ui: where the page under test is, and a guard on the network for the built file.
 *
 * npm run test:ui serves src/ui with npm run dev (playwright.config.ts). npm run test:artifact runs the same specs
 * on dist/chinatown.html opened from disk (playwright.artifact.config.ts, whose baseURL is a file: URL); there the
 * page may load nothing but itself, so every request other than file:, data: and blob: is aborted and fails the
 * test, as does any WebSocket.
 */
import { test as base, expect } from "@playwright/test";

export { expect };
export type { Page, TestInfo } from "@playwright/test";

const LOCAL = /^(?:file|data|blob):/i;

const isFile = (baseURL: string | undefined): baseURL is string => baseURL?.startsWith("file:") ?? false;

export const test = base.extend<{ offlineGuard: void }>({
  offlineGuard: [
    async ({ context, baseURL }, use) => {
      if (!isFile(baseURL)) {
        await use();
        return;
      }
      const outside: string[] = [];
      context.on("request", (request) => {
        if (!LOCAL.test(request.url())) outside.push(request.url());
      });
      await context.route(
        (url) => !LOCAL.test(url.href),
        (route) => route.abort("blockedbyclient"),
      );
      await context.routeWebSocket(/.*/, (ws) => {
        outside.push(ws.url());
        return ws.close();
      });
      await use();
      expect(outside, "file build không được gửi yêu cầu nào ra ngoài chính nó").toEqual([]);
    },
    { auto: true },
  ],
});

/** Address of the page with `hash` ("#choi"; "" for the default mode), for page.goto. */
export function appUrl(hash = ""): string {
  const baseURL = test.info().project.use.baseURL;
  return isFile(baseURL) ? `${baseURL}${hash}` : `/${hash}`;
}
