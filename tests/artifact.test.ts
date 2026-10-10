import { describe, expect, it } from "vitest";
import { MAX_ARTIFACT_BYTES, artifactProblems, externalReferences, inlineBundle, titleOf } from "../src/tools/artifact.ts";

/** index.html as `vite build` emits it with base "./". */
const PAGE = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <link rel="icon" href="data:," />
    <title>Chinatown Lab</title>
    <script type="module" crossorigin src="./assets/index-a1.js"></script>
    <link rel="stylesheet" crossorigin href="./assets/style-b2.css">
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;
const JS = { fileName: "assets/index-a1.js", text: 'const ns=`http://www.w3.org/2000/svg`;render("app");' };
const CSS = { fileName: "assets/style-b2.css", text: "body{color:red}" };

describe("inlineBundle", () => {
  it("puts the module script and the stylesheet in place of their tags", () => {
    const html = inlineBundle(PAGE, [JS, CSS]);
    expect(html).toContain(`<script type="module">${JS.text}</script>`);
    expect(html).toContain(`<style>${CSS.text}</style>`);
    expect(html).not.toContain("assets/");
    expect(html).not.toContain("crossorigin");
    expect(html).toContain('<link rel="icon" href="data:," />');
    expect(artifactProblems(html)).toEqual([]);
  });

  it("keeps a $ of the code as it is", () => {
    const js = { ...JS, text: "const a=`$&`+'$1'+\"$$\";" };
    expect(inlineBundle(PAGE, [js, CSS])).toContain(`<script type="module">${js.text}</script>`);
  });

  it("writes </script in the code so that it does not end the element", () => {
    const js = { ...JS, text: 'const s="</script>"+`</SCRIPT >`+/<\\/script/.source;' };
    const html = inlineBundle(PAGE, [js, CSS]);
    const body = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1];
    expect(body).toBe('const s="<\\/script>"+`<\\/SCRIPT >`+/<\\/script/.source;');
  });

  it("does not read the text it puts inline as markup", () => {
    const js = { ...JS, text: 'const tag=`<link rel="stylesheet" href="./assets/style-b2.css">`;' };
    const html = inlineBundle(PAGE, [js, CSS]);
    expect(html).toContain(`<script type="module">${js.text}</script>`);
    expect(html).toContain(`<style>${CSS.text}</style>`);
  });

  it("stops on text that cannot stand inside its element", () => {
    expect(() => inlineBundle(PAGE, [{ ...JS, text: 'const c="<!--";' }, CSS])).toThrow("<!--");
    expect(() => inlineBundle(PAGE, [JS, { ...CSS, text: "a{content:'</style>'}" }])).toThrow("</style");
  });

  it("stops when a tag links a file the build does not have, or a file is linked by no tag", () => {
    expect(() => inlineBundle(PAGE, [JS])).toThrow("style-b2.css");
    expect(() => inlineBundle(PAGE, [JS, CSS, { fileName: "assets/logo.png", text: "" }])).toThrow("assets/logo.png");
    expect(() => inlineBundle(PAGE.replace('type="module" ', ""), [JS, CSS])).toThrow("module");
    const twice = PAGE.replace("</head>", '<link rel="stylesheet" href="./assets/style-b2.css"></head>');
    expect(() => inlineBundle(twice, [JS, CSS])).toThrow("hai lần");
    const preload = PAGE.replace("</head>", '<link rel="modulepreload" href="./assets/index-a1.js"></head>');
    expect(() => inlineBundle(preload, [JS, CSS])).toThrow("stylesheet");
  });
});

describe("externalReferences", () => {
  const page = (head: string, script = "", style = "") =>
    `<html><head><title>T</title>${head}<style>${style}</style></head><body><script type="module">${script}</script></body></html>`;

  it("finds what would load from the network or from another file", () => {
    expect(externalReferences(page('<script src="https://cdn.example/x.js"></script>'))).toEqual([
      'src="https://cdn.example/x.js"',
    ]);
    expect(externalReferences(page('<link rel="stylesheet" href="//fonts.example/css">'))).toHaveLength(1);
    expect(externalReferences(page('<img src="./board.png">'))).toEqual(['src="./board.png"']);
    expect(externalReferences(page('<img srcset="https://x.example/a.png 2x">'))).toHaveLength(1);
    expect(externalReferences(page("", "", "@font-face{src:url(https://fonts.example/a.woff2)}"))).toEqual([
      "url(https://fonts.example/a.woff2",
    ]);
    expect(externalReferences(page("", "", '@import "theme.css";'))).toEqual(['@import "theme.css";']);
    expect(externalReferences(page('<div style="background:url(//x.example/a.png)"></div>'))).toHaveLength(1);
    expect(externalReferences(page("", 'e.src="https://x.example/a.js"'))).toEqual(['src="https://x.example/a.js']);
    expect(externalReferences(page("", "fetch(u).then(r=>r.json())"))).toEqual(["fetch("]);
    expect(externalReferences(page("", "const w=new WebSocket(u)"))).toEqual(["new WebSocket"]);
  });

  it("lets data: URLs, fragments, text links and URLs that are only text pass", () => {
    const head = '<link rel="icon" href="data:,"><a href="https://rulespal.com/chinatown/rulebook">luật</a><a href="#xem">Xem</a>';
    const script = 'const ns="http://www.w3.org/2000/svg",src={url:`https://rulespal.com`},a=h("a",{href:"https://x.example"});';
    expect(externalReferences(page(head, script, ".a{background:url(data:image/png;base64,AA==)}"))).toEqual([]);
  });
});

describe("artifactProblems", () => {
  it("requires a title and at most 16 MB", () => {
    expect(titleOf("<title> Chinatown Lab </title>")).toBe("Chinatown Lab");
    expect(artifactProblems("<html><head></head></html>")).toEqual(["thiếu thẻ title có tên trang"]);
    const big = `<title>T</title><p>${"x".repeat(MAX_ARTIFACT_BYTES)}</p>`;
    expect(artifactProblems(big)).toHaveLength(1);
    expect(artifactProblems(big)[0]).toContain("quá");
  });
});
