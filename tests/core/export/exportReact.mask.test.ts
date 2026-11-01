import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 023 · D8: grupos de máscara en HTML y en el TSX (compilado de verdad con esbuild y pintado con react-dom). */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Máscaras",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";

const maskGroup = (mask: Partial<JavNode>): JavNode => ({
  id: "mg",
  type: "group",
  name: "Grupo de máscara",
  x: 20,
  y: 30,
  children: [
    { id: "shape", type: "ellipse", x: 10, y: 0, width: 100, height: 100, fill: "#00ff00", mask: true, ...mask } as JavNode,
    { id: "photo", type: "rect", x: 0, y: 0, width: 160, height: 120, fill: "#ff0000" },
    { id: "label", type: "text", x: 8, y: 8, text: "Hola" },
  ],
});

const screen = (children: JavNode[]): JavNode => ({ id: "screen", type: "frame", name: "Pantalla", width: 390, height: 300, fill: "#ffffff", children });

const require = createRequire(import.meta.url);

/** Compila el TSX con esbuild (tsx → cjs, JSX automático) y lo pinta con react-dom. Falla si no compila. */
function render(tsx: string, name: string): string {
  const { code, warnings } = transformSync(tsx, { loader: "tsx", format: "cjs", jsx: "automatic" });
  assert.deepEqual(warnings, []);
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  new Function("require", "module", "exports", code)(require, mod, mod.exports);
  return renderToStaticMarkup(createElement(mod.exports[name] as ComponentType));
}

/** Ningún valor de máscara en un `className`: van en `style`. */
function assertNoDataInClasses(tsx: string): void {
  for (const m of tsx.matchAll(/className="([^"]*)"/g)) assert.doesNotMatch(m[1], /path\(|url\(|clip|mask/i, m[1]);
}

test("React: forma → clipPath en línea en el grupo y `invisible` en la máscara", () => {
  const { tsx, name } = exportReact(docWith([screen([maskGroup({})])]), "screen");
  assert.match(tsx, /data-name="Grupo de máscara"/);
  assert.match(tsx, /style=\{\{"clipPath":"path\(\\"M60 0 C/);
  const maskLine = tsx.split("\n").find((l) => l.includes("bg-[#00ff00]"))!;
  assert.ok(maskLine.split('className="')[1].split('"')[0].split(" ").includes("invisible"), maskLine);
  for (const other of tsx.split("\n").filter((l) => l.includes("bg-[#ff0000]") || l.includes("Hola"))) assert.doesNotMatch(other, /invisible/);
  assertNoDataInClasses(tsx);
  const html = render(tsx, name);
  assert.match(html, /style="clip-path:path\(&quot;M60 0 C/);
  assert.match(html, /class="[^"]*invisible[^"]*"/);
});

test("React: path evenodd, estrella girada e imagen con alfa", () => {
  const paths = [
    { closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] },
    { closed: true, points: [{ x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }, { x: 25, y: 75 }] },
  ];
  const evenodd = exportReact(docWith([screen([maskGroup({ type: "path", paths, fillRule: "evenodd", x: 0 })])]), "screen");
  assert.match(evenodd.tsx, /"clipPath":"path\(evenodd, \\"M0 0 L100 0 L100 100 L0 100 Z M25 25/);
  assert.match(render(evenodd.tsx, evenodd.name), /clip-path:path\(evenodd, &quot;M0 0/);

  const star = exportReact(docWith([screen([maskGroup({ type: "star", rotation: 30 })])]), "screen");
  assert.match(star.tsx, /"clipPath":"path\(\\"M/);
  // La rotación de la máscara solo cambia la geometría del recorte (su clase `rotate-*` sigue en la máscara invisible).
  assert.notEqual(star.tsx.match(/"clipPath":"[^}]*"/)![0], exportReact(docWith([screen([maskGroup({ type: "star" })])]), "screen").tsx.match(/"clipPath":"[^}]*"/)![0]);
  render(star.tsx, star.name);

  const img = exportReact(docWith([screen([maskGroup({ type: "image", src: PNG, x: 4, y: 6, width: 80, height: 60 })])]), "screen");
  assert.match(img.tsx, /"maskImage":"url\(\\"data:image\/png;base64,/);
  assert.match(img.tsx, /"maskSize":"80px 60px","maskPosition":"4px 6px","maskRepeat":"no-repeat","maskMode":"alpha"/);
  assertNoDataInClasses(img.tsx);
  const html = render(img.tsx, img.name);
  assert.match(html, /mask-image:url\(&quot;data:image\/png;base64,/);
  // La imagen máscara sigue siendo un `<img>`, invisible.
  assert.match(html, /<img [^>]*class="[^"]*invisible/);
});

test("React: imagen máscara con crop → mask-size de la imagen completa", () => {
  const out = exportReact(docWith([screen([maskGroup({ type: "image", src: PNG, x: 0, y: 0, width: 100, height: 50, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } })])]), "screen");
  assert.match(out.tsx, /"maskSize":"200px 50px","maskPosition":"-100px 0px"/);
  render(out.tsx, out.name);
});

test("React: máscara oculta → sin recorte (y la máscara `hidden`, sin `invisible`)", () => {
  const { tsx, name } = exportReact(docWith([screen([maskGroup({ visible: false })])]), "screen");
  assert.doesNotMatch(tsx, /clipPath|maskImage|invisible/);
  assert.ok(tsx.split("\n").find((l) => l.includes("bg-[#00ff00]"))!.includes("hidden"));
  render(tsx, name);
});

test("React: sin máscara, el TSX de un grupo no cambia", () => {
  const plain = maskGroup({ mask: undefined });
  const { tsx } = exportReact(docWith([screen([plain])]), "screen");
  assert.doesNotMatch(tsx, /style=|invisible/);
});

test("React: componente con grupo de máscara dentro (instancia expandida) recorta igual", () => {
  const comp: JavNode = { id: "badge", type: "frame", name: "Badge", reusable: true, width: 200, height: 160, children: [maskGroup({})] };
  const inst: JavNode = { id: "b1", type: "instance", ref: "badge", x: 0, y: 0 };
  const { tsx, name } = exportReact(docWith([comp, screen([inst])]), "screen");
  assert.match(tsx, /"clipPath":"path\(\\"M60 0/);
  render(tsx, name);
});

test("React: componente cuya raíz es un grupo de máscara → recorte en la raíz e `invisible` en la máscara", () => {
  const comp: JavNode = { ...maskGroup({}), id: "mgc", name: "Avatar", reusable: true, x: 0, y: 0 };
  const inst: JavNode = { id: "a1", type: "instance", ref: "mgc", x: 0, y: 0 };
  const { tsx, name } = exportReact(docWith([comp, screen([inst])]), "screen");
  assert.match(tsx, /export function Avatar\(/);
  assert.match(tsx, /<Avatar /);
  assert.match(tsx, /"clipPath":"path\(\\"M60 0 C/);
  const maskLine = tsx.split("\n").find((l) => l.includes("bg-[#00ff00]"))!;
  assert.ok(maskLine.split('className="')[1].split('"')[0].split(" ").includes("invisible"), maskLine);
  for (const other of tsx.split("\n").filter((l) => l.includes("bg-[#ff0000]") || l.includes("Hola"))) assert.doesNotMatch(other, /invisible/);
  assertNoDataInClasses(tsx);
  const html = render(tsx, name);
  assert.match(html, /style="clip-path:path\(&quot;M60 0 C/);
  assert.equal(html.match(/class="[^"]*\binvisible\b[^"]*"/g)?.length, 1);

  // Sin máscara, el componente-grupo no gana `invisible` ni recorte.
  const plain: JavNode = { ...maskGroup({ mask: undefined }), id: "mgc", name: "Avatar", reusable: true, x: 0, y: 0 };
  const out = exportReact(docWith([plain, screen([inst])]), "screen");
  assert.doesNotMatch(out.tsx, /invisible|clipPath/);
});

test("HTML: clip-path en el grupo, visibility:hidden en la máscara; imagen con -webkit-mask-*", () => {
  const html = exportHtml(docWith([screen([maskGroup({})])]), "screen");
  assert.match(html, /clip-path:path\(&quot;M60 0 C/);
  assert.match(html, /visibility:hidden/);
  assert.doesNotMatch(html, /mask-image/);

  const img = exportHtml(docWith([screen([maskGroup({ type: "image", src: PNG, width: 80, height: 60 })])]), "screen");
  assert.match(img, /;mask-image:url\(&quot;data:image\/png;base64,[^)]*\);mask-size:80px 60px;mask-position:10px 0px;mask-repeat:no-repeat;mask-mode:alpha/);
  assert.match(img, /-webkit-mask-image:url\(&quot;data:image\/png;base64,[^)]*\);-webkit-mask-size:80px 60px;-webkit-mask-position:10px 0px;-webkit-mask-repeat:no-repeat/);

  const hidden = exportHtml(docWith([screen([maskGroup({ visible: false })])]), "screen");
  assert.doesNotMatch(hidden, /clip-path|visibility/);
});
