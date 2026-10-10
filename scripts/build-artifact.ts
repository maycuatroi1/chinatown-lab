/**
 * npm run build:artifact
 *
 * Builds the page of src/ui (replay viewer, play mode, exercises) into one self-contained HTML file,
 * dist/chinatown.html: `vite build` with the config of vite.config.ts, kept in memory, then its script and its
 * stylesheet put inline (src/tools/artifact.ts). The file opens straight from disk and loads nothing from the
 * network. The build stops with exit 1 when the file would not: a second chunk or an asset that cannot be inlined, a
 * src or href to the network, a call that reaches it, more than 16 MB, or no title.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import { artifactProblems, inlineBundle, type BundleFile } from "../src/tools/artifact.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CONFIG = fileURLToPath(new URL("../vite.config.ts", import.meta.url));
const OUT = fileURLToPath(new URL("../dist/chinatown.html", import.meta.url));

/** The files `vite build` emits, kept in memory instead of written to dist/ui. */
async function bundle(): Promise<(Rolldown.OutputChunk | Rolldown.OutputAsset)[]> {
  const result = await build({
    configFile: CONFIG,
    mode: "production",
    logLevel: "warn",
    base: "./",
    build: {
      write: false,
      emptyOutDir: false,
      // Without preload links there is nothing for the module preload polyfill to fetch, so leave it out.
      modulePreload: false,
      cssCodeSplit: false,
      // Anything the CSS or the code imports (an image, a font) becomes a data: URL inside the bundle.
      assetsInlineLimit: () => true,
      reportCompressedSize: false,
    },
  });
  if (!Array.isArray(result) && !("output" in result)) throw new Error("vite build trả về watcher, không phải bản build");
  return (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
}

function text(file: Rolldown.OutputChunk | Rolldown.OutputAsset): string {
  if (file.type === "chunk") return file.code;
  return typeof file.source === "string" ? file.source : new TextDecoder("utf-8", { fatal: true }).decode(file.source);
}

async function main(): Promise<number> {
  const files = await bundle();
  const page = files.find((f) => f.type === "asset" && f.fileName === "index.html");
  if (page === undefined) throw new Error("vite build không sinh index.html");
  const linked: BundleFile[] = files.filter((f) => f !== page).map((f) => ({ fileName: f.fileName, text: text(f) }));
  const html = inlineBundle(text(page), linked);

  const problems = artifactProblems(html);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`build:artifact: ${problem}`);
    return 1;
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, html);
  const bytes = Buffer.byteLength(html, "utf8");
  const parts = linked.map((f) => `${f.fileName} ${Buffer.byteLength(f.text, "utf8")} byte`).join(", ");
  console.log(`${relative(ROOT, OUT)}: ${bytes} byte (${(bytes / 1024).toFixed(1)} KiB), nhúng ${parts}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`build:artifact: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  },
);
