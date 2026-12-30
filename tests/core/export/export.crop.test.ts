import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 023 · D6: imágenes recortadas en el HTML (background) y en el TSX (`<img>` envuelto, compilado de verdad). */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Recorte",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";
const photo = (extra: Partial<JavNode> = {}): JavNode => ({ id: "photo", type: "image", name: "Foto", x: 12, y: 16, width: 320, height: 180, src: PNG, radius: 8, ...extra });
const screen = (children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({ id: "screen", type: "frame", name: "Pantalla", width: 390, height: 300, fill: "#ffffff", ...extra, children });

const require = createRequire(import.meta.url);

function render(tsx: string, name: string): string {
  const { code, warnings } = transformSync(tsx, { loader: "tsx", format: "cjs", jsx: "automatic" });
  assert.deepEqual(warnings, []);
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  new Function("require", "module", "exports", code)(require, mod, mod.exports);
  return renderToStaticMarkup(createElement(mod.exports[name] as ComponentType));
}

test("HTML: background-size/position del recorte, sin el fit", () => {
  const html = exportHtml(docWith([screen([photo({ fit: "contain", crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } })])]), "screen");
  assert.match(html, /background-image:url\(&quot;data:image\/png;base64,[^)]*\);background-size:200% 200%;background-position:100% 50%;background-repeat:no-repeat/);
  assert.doesNotMatch(html, /background-size:contain/);
});

test("HTML sin crop: idéntico a antes (cover centrado)", () => {
  const html = exportHtml(docWith([screen([photo()])]), "screen");
  assert.match(html, /background-size:cover;background-position:center;background-repeat:no-repeat/);
});

test("React: caja relative overflow-hidden con las clases del nodo y la imagen completa en línea", () => {
  const { tsx, name } = exportReact(docWith([screen([photo({ fit: "contain", crop: { x: 0.5, y: 0, w: 0.5, h: 1 } })])]), "screen");
  const lines = tsx.split("\n");
  const imgAt = lines.findIndex((l) => l.includes("<img "));
  const img = lines[imgAt];
  const box = lines[imgAt - 1];
  assert.match(img, /className="absolute max-w-none" style=\{\{"left":"-100%","top":"0%","width":"200%","height":"100%"\}\} \/>/);
  // U12: sin `alt` explícito se conserva el `alt=""` previo; el nombre «Foto» nunca es la alternativa.
  assert.match(img, /alt=""/);
  const boxClasses = box.match(/className="([^"]*)"/)![1].split(" ");
  for (const c of ["absolute", "left-[12px]", "top-[16px]", "w-[320px]", "h-[180px]", "overflow-hidden", "rounded-[8px]"]) assert.ok(boxClasses.includes(c), `${c} en ${box}`);
  // `fit` no se aplica y `relative` no pisa a `absolute`.
  assert.ok(!boxClasses.some((c) => c.startsWith("object-")), box);
  assert.ok(!boxClasses.includes("relative"), box);
  assert.match(lines[imgAt + 1], /^\s*<\/div>$/);
  // Los porcentajes nunca van en className.
  for (const m of tsx.matchAll(/className="([^"]*)"/g)) assert.doesNotMatch(m[1], /%|url\(/);

  const html = render(tsx, name);
  assert.match(html, /<div class="[^"]*overflow-hidden[^"]*"><img src="data:image\/png;base64,[^"]*" alt="" class="absolute max-w-none" style="left:-100%;top:0%;width:200%;height:100%"\/><\/div>/);
});

test("React en auto layout: la caja recortada lleva relative (bloque contenedor del <img>)", () => {
  const { tsx, name } = exportReact(
    docWith([screen([photo({ crop: { x: 0, y: 0, w: 0.5, h: 0.5 } })], { layout: "vertical", gap: 8 })]),
    "screen",
  );
  const box = tsx.split("\n")[tsx.split("\n").findIndex((l) => l.includes("<img ")) - 1];
  const classes = box.match(/className="([^"]*)"/)![1].split(" ");
  assert.ok(classes.includes("relative") && classes.includes("overflow-hidden") && classes.includes("shrink-0"), box);
  render(tsx, name);
});

test("React raíz exportada recortada: relative una sola vez", () => {
  const { tsx, name } = exportReact(docWith([photo({ crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } })]), "photo");
  const box = tsx.split("\n")[tsx.split("\n").findIndex((l) => l.includes("<img ")) - 1];
  assert.equal(box.match(/\brelative\b/g)?.length, 1, box);
  assert.match(tsx, /"left":"-50%","top":"-50%","width":"200%","height":"200%"/);
  render(tsx, name);
});

test("React sin crop: el <img> de siempre (object-cover, sin envoltorio)", () => {
  const { tsx } = exportReact(docWith([screen([photo()])]), "screen");
  const img = tsx.split("\n").find((l) => l.includes("<img "))!;
  assert.match(img, /object-cover/);
  assert.doesNotMatch(tsx, /max-w-none|overflow-hidden/);
});

test("React en modo capas: el src recortado es una capa de background (como el canvas)", () => {
  // Lista de capas (spec 012): `JavNode.fill` solo tipa la forma simple.
  const fill = [{ type: "image", src: PNG, opacity: 0.5 }] as unknown as JavNode["fill"];
  const { tsx, name } = exportReact(docWith([screen([photo({ fill, crop: { x: 0.5, y: 0, w: 0.5, h: 1 } })])]), "screen");
  assert.match(tsx, /"background":"url\(\\"data:image\/png;base64,[^"]*\\"\) 100% 0% \/ 200% 100% no-repeat"/);
  assert.doesNotMatch(tsx, /max-w-none/);
  render(tsx, name);
});
