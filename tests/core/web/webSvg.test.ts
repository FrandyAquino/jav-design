// Lista blanca del SVG de importar web (spec 025 / 066 · C2) y su comprobación lineal para el hilo principal (#5).
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSvgXml, type SvgElement } from "../../../src/core/model/svgXml.ts";
import { cleanWebSvg, isCleanWebSvg, WEB_SVG_ATTRS, WEB_SVG_ELEMENTS } from "../../../src/core/web/webSvg.ts";
import { parseWebTree, WEB_LIMITS } from "../../../src/core/web/webTree.ts";

const NS = 'xmlns="http://www.w3.org/2000/svg"';

/** Todo lo que el importador lee de `xml` está en la lista blanca, sin texto y con referencias internas. */
function assertWhitelisted(xml: string): void {
  const stack: SvgElement[] = [parseSvgXml(xml)];
  while (stack.length > 0) {
    const el = stack.pop()!;
    assert.ok(WEB_SVG_ELEMENTS.includes(el.name), `elemento ${el.name}`);
    assert.equal(el.text ?? "", "", "sin texto");
    for (const [k, v] of Object.entries(el.attrs)) {
      if (k === "xmlns") {
        assert.equal(v, "http://www.w3.org/2000/svg");
        continue;
      }
      assert.ok(WEB_SVG_ATTRS.includes(k.toLowerCase()), `atributo ${k}`);
      if (k === "id") assert.match(v, /^j\d+$/);
      if (k === "href" && el.name !== "image") assert.match(v, /^#j\d+$/);
      if (/url\(/i.test(v)) assert.match(v, /^url\(#j\d+\)$/);
    }
    stack.push(...el.children);
  }
}

const HOSTILE = [
  `<svg ${NS} width="20" height="10" aria-label="CANARIO-066-ARIA"><rect width="1" height="1"/></svg>`,
  `<svg ${NS}><title>CANARIO-066-TITLE</title></svg>`,
  `<svg ${NS}><text>CANARIO-066-TEXT</text></svg>`,
  `<svg ${NS}><style>circle{display:none}</style><circle r="1"/></svg>`,
  `<svg ${NS}><!-- CANARIO-066 --><rect/></svg>`,
  `<svg ${NS}><![CDATA[CANARIO-066]]></svg>`,
  `<?xml version="1.0"?><svg ${NS}/>`,
  `<!DOCTYPE svg [<!ENTITY a "b">]><svg ${NS}/>`,
  `<svg ${NS}>CANARIO-066</svg>`,
  `<svg ${NS}><rect id="CANARIO-066"/></svg>`,
  `<svg ${NS}><use href="#CANARIO-066"/></svg>`,
  `<svg ${NS}><use href="https://CANARIO-066.example/#j0"/></svg>`,
  `<svg ${NS}><image href="https://CANARIO-066.example/a.png"/></svg>`,
  `<svg ${NS}><rect fill="url(https://CANARIO-066.example/#j0)"/></svg>`,
  `<svg ${NS}><rect fill="url(#j0) red"/></svg>`,
  `<svg ${NS}><rect fill="URL(#CANARIO)"/></svg>`,
  `<svg ${NS}><rect fill="&#117;rl(#x)"/></svg>`,
  `<svg ${NS}><rect fill="a" fill="b"/></svg>`,
  `<svg ${NS}><rect class="c"/></svg>`,
  `<svg ${NS}><rect style="fill:red"/></svg>`,
  `<svg ${NS}><rect onclick="x"/></svg>`,
  `<svg ${NS}><rect fill='red'/></svg>`,
  `<svg ${NS}><rect fill=red/></svg>`,
  `<svg ${NS}><rect fill="a<b"/></svg>`,
  `<svg ${NS}><svg:rect/></svg>`,
  `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink"/>`,
  `<svg xmlns="urn:otro"/>`,
  `<svg ${NS}><foreignObject/></svg>`,
  `<svg ${NS}><RECT/></svg>`,
  `<svg ${NS}><lineargradient/></svg>`,
  `<svg ${NS}><rect></g></svg>`,
  `<svg ${NS}><g>`,
  `<svg ${NS}/><svg ${NS}/>`,
  `<g/>`,
  `<svg ${NS}><rect/ ></svg>`,
  `<svg ${NS}><rectfill="x"/></svg>`,
  `<svg${NS}/>`,
  ``,
];

test("isCleanWebSvg: acepta la salida de cleanWebSvg y la copia de la página; lo aceptado cumple la lista blanca", () => {
  const page = `<svg viewBox="0 0 120 120" fill="rgb(0, 0, 0)" stroke="none" stroke-width="1px" color="rgb(31, 41, 55)" width="120" height="120" ${NS}><path d="M0 0h6v4h-6z" fill="rgb(15, 118, 110)"/><g display="none" visibility="hidden"><linearGradient id="j0"><stop offset="0" stop-color="#f00"/></linearGradient><rect fill="url(#j0)" stroke="none"/><use href="#j0"/><image href="data:image/png;base64,AAAA"/></g></svg>`;
  assert.equal(isCleanWebSvg(page), true);
  assertWhitelisted(page);
  assert.equal(isCleanWebSvg(` \n${page}\n `), true, "blancos fuera de las etiquetas");
  assert.equal(isCleanWebSvg(`<svg ${NS}><rect d="a &amp; b &lt; &quot;"/></svg>`), true, "entidades con nombre");
  for (const raw of [page, ...HOSTILE]) {
    const clean = cleanWebSvg(raw);
    if (clean) {
      assert.equal(isCleanWebSvg(clean), true, `la salida de cleanWebSvg pasa: ${clean}`);
      assertWhitelisted(clean);
    }
  }
});

test("isCleanWebSvg: rechaza texto, comentarios, DOCTYPE, atributos o referencias fuera de la lista y XML roto", () => {
  for (const xml of HOSTILE) assert.equal(isCleanWebSvg(xml), false, xml);
});

test("parseWebTree: un SVG ya limpio pasa tal cual (sin reescribir); uno hostil se reescribe y no deja canarios", () => {
  const tree = (svgs: string[]) => ({
    v: 1,
    viewport: { w: 100, h: 100 },
    page: { w: 100, h: 100, measuredH: 100, bg: "#ffffff" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 100, h: 100 }, style: {}, children: svgs.map((_, i) => ({ k: "svg", box: { x: 0, y: 0, w: 10, h: 10 }, svg: i })) },
    images: [],
    svgs,
    counts: {},
  });
  const clean = `<svg width="24" height="24" ${NS}><path d="M0 0h1v1z" fill="rgb(1, 2, 3)"/></svg>`;
  const out = parseWebTree(tree([clean, ...HOSTILE.filter((h) => /^\s*<svg[\s>]/i.test(h))]));
  assert.equal(out.svgs[0], clean, "mismo texto: no se reescribe");
  for (const s of out.svgs) {
    assert.doesNotMatch(s, /CANARIO-066/);
    if (s) assertWhitelisted(s);
  }
  assert.ok(out.svgs.every((s) => s.length <= WEB_LIMITS.maxSvgChars));
});
