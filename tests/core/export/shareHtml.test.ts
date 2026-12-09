import assert from "node:assert/strict";
import { test } from "node:test";
import { parseShareInfo, remoteImagesError, shareFileName } from "../../../src/core/export/share.ts";
import {
  inlineLucide,
  isShareableHref,
  prepareShareDocument,
  remoteImageLayers,
  renderShareBody,
  shareDocument,
  snapshotPages,
  textChars,
  validateShareHtml,
} from "../../../src/core/export/shareHtml.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { iconRefsIn } from "../../../src/core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../../src/core/render/iconSets.ts";
import { HOSTILE, PNG, richDocument } from "../../helpers/shareFixtures.ts";

const NOW = "2026-11-06T14:05:00.000Z";

async function render(doc = richDocument()) {
  const prepared = prepareShareDocument(doc);
  await ensureIconCatalogs();
  const icons = await preloadIconGlyphs(iconRefsIn(prepared, snapshotPages(prepared).flatMap((p) => p.children)));
  const body = renderShareBody(prepared, icons, NOW);
  return { prepared, body, html: shareDocument({ title: prepared.name, body, fontFaces: [] }) };
}

test("enlaces: externos, mailto, tel y anclas sí; rutas, localhost y loopback no", () => {
  for (const ok of ["https://example.com/a?b=1", "http://example.org", "mailto:a@b.co", "tel:+34 600 000 000", "#seccion"]) assert.ok(isShareableHref(ok), ok);
  for (const bad of ["/api/rpc", "/", "http://localhost:4573/", "http://127.0.0.1/x", "http://127.1.2.3/", "http://[::1]:4573/", "http://app.localhost/", "http://0.0.0.0/", "javascript:alert(1)", "data:text/html,x", "//evil.example", "https://user:pw@example.com/"]) {
    assert.equal(isShareableHref(bad), false, bad);
  }
});

test("prepareShareDocument quita enlaces internos sin tocar el original", () => {
  const doc = richDocument();
  const out = prepareShareDocument(doc);
  const hero = (d: typeof doc) => d.pages[0]!.children[0]!.children!;
  assert.equal(hero(out).find((n) => n.id === "t-api")!.href, undefined);
  assert.equal(hero(out).find((n) => n.id === "t-local")!.href, undefined);
  assert.equal(hero(out).find((n) => n.id === "t-ext")!.href, "https://example.com/ok");
  assert.equal(hero(doc).find((n) => n.id === "t-api")!.href, "/api/rpc", "el original queda igual");
});

test("el cuerpo escapa todo el texto hostil y valida limpio; sin JS ni Lucide por CDN", async () => {
  const { html } = await render();
  const check = validateShareHtml(html);
  assert.deepEqual(check, { remote: 0, problems: [] });
  assert.doesNotMatch(html, /<script|<img|data-lucide|unpkg|<link/i);
  assert.match(html, /&lt;\/div&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<section id="jav-p-2" class="jav-p"[^>]*>[\s\S]*<section id="jav-p-1" class="jav-p jav-first"/, "la primera página va la última (se ve sin ancla)");
  assert.doesNotMatch(html, /OCULTA-LIB/);
  // Contenido desplazado: la raíz en x=-120, y=-40 queda dentro de la sección.
  assert.match(html, /<div class="jav-canvas" style="position:absolute;left:160px;top:80px">/);
});

test("página vacía y documento sin texto: marcado propio, sin errores", async () => {
  const doc = blankDocument("Vacío");
  const { html, body } = await render(doc);
  assert.match(html, /Esta página está vacía\./);
  assert.equal(body.pages, 1);
  assert.equal(validateShareHtml(html).problems.length, 0);
});

test("imágenes remotas o rutas: el validador las cuenta y se nombran las capas", async () => {
  const doc = richDocument();
  doc.pages[0]!.children.push({ id: "remote", type: "image", name: "Foto remota", src: "https://images.example/x.png", x: 0, y: 0 } as JavNode);
  doc.pages[1]!.children.push({ id: "rel", type: "image", name: "Ruta", src: "img/a.png", x: 0, y: 0 } as JavNode);
  const { html, prepared } = await render(doc);
  assert.equal(validateShareHtml(html).remote, 2);
  const layers = remoteImageLayers(prepared);
  assert.deepEqual(layers, { names: ["Foto remota", "Ruta"], count: 2 });
  const msg = remoteImagesError(layers.names, layers.count);
  assert.match(msg, /2 imágenes que no están guardadas dentro del archivo \(por ejemplo en «Foto remota», «Ruta»\)/);
  assert.match(msg, /arrastra el archivo al lienzo/);
});

test("validateShareHtml rechaza lo que no está en la lista blanca", () => {
  const ok = shareDocument({ title: "x", body: { html: "<p>hola</p>", pages: 1, chars: new Set() }, fontFaces: [] });
  assert.deepEqual(validateShareHtml(ok).problems, []);
  const inject = (body: string, faces: string[] = []) => validateShareHtml(shareDocument({ title: "x", body: { html: body, pages: 1, chars: new Set() }, fontFaces: faces }));
  const cases: [string, string[]?][] = [
    ["<script>alert(1)</script>"],
    ['<img src="x">'],
    ['<div onclick="x">a</div>'],
    ['<div role="heading" aria-level="7">x</div>'],
    ['<div role="heading">x</div>'],
    ['<div role="application">x</div>'],
    ['<div role="list" aria-level="1">x</div>'],
    ['<a href="/api/rpc">x</a>'],
    ['<a href="javascript:alert(1)">x</a>'],
    ['<div style="background:url(&quot;https://evil.example/x.png&quot;)">x</div>'],
    ['<div style="background:url(&quot;data:text/html;base64,PHA+&quot;)">x</div>'],
    ['<div style="background:u\\72 l(https://evil)">x</div>'],
    ['<div style="width:expression(alert(1))">x</div>'],
    ['<div id="hero">x</div>'],
    ['<svg xmlns="http://evil.example"></svg>'],
    ["<iframe></iframe>"],
    ["<div>"],
    ["<p>a < b</p>"],
    ["<!-- sin cerrar"],
    ["<p>x</p>", ["@import url(https://evil.example/a.css);"]],
    ["<p>x</p>", ['@font-face { font-family: "X"; src: url(https://fonts.gstatic.com/a.woff2); }']],
    ['<meta http-equiv="refresh" content="0;url=https://evil.example">'],
  ];
  for (const [body, faces] of cases) {
    const r = inject(body, faces);
    assert.ok(r.problems.length > 0 || r.remote > 0, body);
  }
  // Un CSP del meta alterado o duplicado.
  const tampered = ok.replace("default-src 'none'; ", "");
  assert.ok(validateShareHtml(tampered).problems.includes("CSP del meta alterada"));
});

test("inlineLucide sustituye cada <i data-lucide> y lanza si falta un glifo", () => {
  const glyph = { viewBox: "0 0 24 24", mode: "stroke" as const, paths: ["M5 12h14", "bad\"/><script>"] };
  const out = inlineLucide('<div><i data-lucide="x" style="width:100%;height:100%"></i></div>', () => glyph);
  assert.equal(out, '<div><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></div>');
  assert.throws(() => inlineLucide('<i data-lucide="y" style="width:100%;height:100%"></i>', () => null), /faltan los trazados de los iconos lucide:y/);
});

test("textChars: texto visible con entidades decodificadas, sin etiquetas ni comentarios", () => {
  const chars = textChars('<p class="a">&lt;é&gt;</p><!-- ω -->');
  assert.deepEqual([...chars].map((c) => String.fromCodePoint(c)).sort(), ["<", ">", "é"].sort());
});

test("nombres de archivo y ShareInfo del cliente", () => {
  assert.equal(shareFileName(`Mi ${HOSTILE}`, NOW), "Mi-div-script-alert-1-script-img-src-x-onerror-alert-2-url-http-evil.example-x-snapshot-20261106-1405.html");
  assert.equal(shareFileName("../../etc", NOW), "etc-snapshot-20261106-1405.html");
  const good = { id: "a".repeat(64), url: `http://127.0.0.1:4573/s/${"A".repeat(43)}`, downloadUrl: `http://127.0.0.1:4573/s/${"A".repeat(43)}/download`, title: "x", pages: 1, bytes: 10, revision: "r", createdAt: NOW, fileName: "x.html" };
  assert.deepEqual(parseShareInfo(good), good);
  assert.equal(parseShareInfo({ ...good, url: "https://evil.example/s/x" }), null);
  assert.equal(parseShareInfo({ ...good, downloadUrl: "javascript:alert(1)" }), null);
  assert.equal(parseShareInfo({ ...good, pages: -1 }), null);
  void PNG;
});
