/**
 * The one-file build of the page (npm run build:artifact): puts the script and the stylesheet that `vite build`
 * emits into the HTML itself, so the file opens from disk with no request but for itself, then checks the result.
 * Node only.
 *
 * Chrome does not load a module script from a file:// URL (the fetch is cross-origin), so the bundle cannot stay a
 * separate file next to the page; inline it runs, and it is still a module, so it runs after the document is parsed.
 */

/** A file `vite build` emitted, as text. */
export interface BundleFile {
  /** Path in the output directory, as the bundler names it (assets/index-x.js). */
  readonly fileName: string;
  readonly text: string;
}

/** Most bytes the file may have: the limit of a published artifact. */
export const MAX_ARTIFACT_BYTES = 16_000_000;

/** Path of `ref` in the output directory, or null when it does not point to a file there (data:, #, a URL). */
function localPath(ref: string): string | null {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref)) return null;
  return ref.replace(/^\.?\//, "");
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return match === null ? null : (match[1] ?? match[2] ?? match[3] ?? "");
}

/**
 * Script text safe inside a script element. Only `</script` ends the element early; in a string, a template or a
 * regular expression `<\/script` means the same. `<!--` would change how the HTML parser reads the rest of the
 * element, and no way to write it differently is safe in every place it can stand, so it stops the build.
 */
function scriptText(file: BundleFile): string {
  if (file.text.includes("<!--")) throw new Error(`${file.fileName} chứa "<!--", không nhúng an toàn vào thẻ script được`);
  return file.text.replace(/<\/(script)/gi, (_, name: string) => `<\\/${name}`);
}

function styleText(file: BundleFile): string {
  if (/<\/style/i.test(file.text)) throw new Error(`${file.fileName} chứa "</style", không nhúng vào thẻ style được`);
  return file.text;
}

/**
 * `html` with every script and stylesheet of `files` it links put inline, in place of its tag. Throws when a tag
 * links a file that is not in `files`, when a file of `files` is linked by no tag (an image the bundler did not
 * inline, a second chunk), or when a text cannot stand inside its element.
 */
export function inlineBundle(html: string, files: readonly BundleFile[]): string {
  const byPath = new Map(files.map((f) => [f.fileName, f] as const));
  const used = new Set<string>();
  const take = (tag: string, ref: string | null): BundleFile => {
    const path = ref === null ? null : localPath(ref);
    const file = path === null ? undefined : byPath.get(path);
    if (file === undefined || path === null) throw new Error(`thẻ ${tag} trỏ tới "${ref ?? ""}", không có trong bản build`);
    if (used.has(path)) throw new Error(`${path} được liên kết hai lần`);
    used.add(path);
    return file;
  };

  // One pass over the page as emitted, so that the text put inline is never read again as markup.
  const out = html.replace(/<script\b[^>]*>\s*<\/script\s*>|<link\b[^>]*>/gi, (tag) => {
    if (/^<script/i.test(tag)) {
      const src = attribute(tag, "src");
      if (src === null) return tag;
      const file = take(tag, src);
      if (attribute(tag, "type") !== "module") throw new Error(`${file.fileName} không phải module script`);
      return `<script type="module">${scriptText(file)}</script>`;
    }
    const href = attribute(tag, "href");
    const rel = attribute(tag, "rel")?.toLowerCase() ?? "";
    if (href === null || localPath(href) === null) return tag;
    if (rel !== "stylesheet") throw new Error(`thẻ ${tag} trỏ tới một file của bản build mà không phải stylesheet`);
    return `<style>${styleText(take(tag, href))}</style>`;
  });

  const left = files.map((f) => f.fileName).filter((name) => !used.has(name));
  if (left.length > 0) throw new Error(`bản build có file không nhúng được vào trang: ${left.join(", ")}`);
  return out;
}

/** `html` without the text of its script and style elements: the markup alone. */
function markupOf(html: string): string {
  return html.replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi, "$1$3");
}

/** Text of the script and style elements of `html`. */
function inlineTexts(html: string, element: "script" | "style"): string[] {
  return [...html.matchAll(new RegExp(`<${element}\\b[^>]*>([\\s\\S]*?)<\\/${element}\\s*>`, "gi"))].map((m) => m[1] ?? "");
}

/** Attributes of an element that make the browser load what they point to. */
const LOADING_ATTRIBUTES = /\s(?:src|href|srcset|poster|data|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
/** A src or href set in code to an http(s) or protocol-relative URL. */
const REMOTE_ASSIGNMENT = /\b(?:src|href)\s*=\s*["'`]\s*(?:https?:)?\/\/[^\s"'`]*/gi;
/** A call in code that reaches the network. */
const NETWORK_CALL = new RegExp(
  [
    String.raw`\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\s*\(`,
    String.raw`\bnew\s+(?:XMLHttpRequest|WebSocket|EventSource)\b`,
  ].join("|"),
  "g",
);
/** A CSS url() to an http(s) or protocol-relative URL. */
const REMOTE_URL = /url\(\s*["']?\s*(?:https?:)?\/\/[^"')\s]*/gi;

/**
 * What in the finished file would make the browser load something by itself, as found in the text:
 * - in the markup, an attribute of any element but a text link (`<a>`) that points to anything but a data: URL or a
 *   #fragment: an http(s) URL, or another file, which would be looked for next to the page;
 * - in a script, a src or href set to an http(s) or protocol-relative URL, or a call that reaches the network
 *   (fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, importScripts);
 * - in a stylesheet or a style attribute, a url() to the network, and in a stylesheet any @import.
 * A link the reader follows by clicking is not a load. An empty list is what the build requires.
 */
export function externalReferences(html: string): string[] {
  const found: string[] = [];
  for (const [tag, name] of markupOf(html).matchAll(/<([a-z][a-z0-9-]*)\b[^>]*>/gi)) {
    if (name?.toLowerCase() === "a") continue;
    for (const match of tag.matchAll(LOADING_ATTRIBUTES)) {
      const ref = (match[1] ?? match[2] ?? match[3] ?? "").trim();
      if (!/^(?:data:|#)/i.test(ref)) found.push(match[0].trim());
    }
  }
  for (const js of inlineTexts(html, "script")) {
    for (const match of js.matchAll(REMOTE_ASSIGNMENT)) found.push(match[0]);
    for (const match of js.matchAll(NETWORK_CALL)) found.push(match[0]);
  }
  const styles = inlineTexts(html, "style");
  for (const css of [...styles, markupOf(html)]) for (const match of css.matchAll(REMOTE_URL)) found.push(match[0]);
  for (const css of styles) for (const match of css.matchAll(/@import\b[^;]*;?/gi)) found.push(match[0]);
  return found;
}

/** Text of the page's title element, or null without one. */
export function titleOf(html: string): string | null {
  const match = /<title>([^<]*)<\/title>/i.exec(html);
  return match === null ? null : (match[1] ?? "").trim();
}

/** Problems of the finished file against the build's requirements; empty when it may be shipped. */
export function artifactProblems(html: string): string[] {
  const problems: string[] = [];
  const bytes = Buffer.byteLength(html, "utf8");
  if (bytes > MAX_ARTIFACT_BYTES) problems.push(`file nặng ${bytes} byte, quá ${MAX_ARTIFACT_BYTES}`);
  for (const ref of externalReferences(html)) problems.push(`tải từ ngoài file: ${ref}`);
  const title = titleOf(html);
  if (title === null || title === "") problems.push("thiếu thẻ title có tên trang");
  return problems;
}
