import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { documentGoogleHref } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 030 · D5: el HTML pinta el contenido de los slots en su sitio (sin código propio) y sus fuentes. */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Slots",
    variables: {},
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

const card: JavNode = {
  id: "card",
  type: "frame",
  name: "Tarjeta",
  reusable: true,
  x: 0,
  y: 0,
  width: 320,
  height: 240,
  layout: "vertical",
  children: [
    { id: "card-title", type: "text", name: "Título", text: "Título" },
    { id: "card-body", type: "frame", name: "Cuerpo", width: "fill", height: 120, layout: "vertical", slot: {} },
  ],
};

const inst: JavNode = {
  id: "c1",
  type: "instance",
  ref: "card",
  x: 400,
  y: 0,
  children: [
    { id: "hola", type: "text", name: "Saludo", text: "Hola slot", fontFamily: "Roboto", fontWeight: 500, slotOf: "card-body" },
    { id: "perdido", type: "text", name: "Huérfano", text: "Texto huérfano", fontFamily: "Lobster", slotOf: "no-existe" },
  ],
};

const doc = docWith([card, inst]);

test("HTML: el contenido sale dentro del frame slot de su instancia", () => {
  const html = exportHtml(doc, "c1");
  const body = html.indexOf('data-name="Cuerpo"');
  const hola = html.indexOf("Hola slot");
  assert.ok(body > 0 && hola > body, "el texto va tras abrir el frame slot");
  // Directamente dentro del frame slot (es su único hijo) y no fuera de la tarjeta.
  assert.match(html, /data-name="Cuerpo">\s*<div [^>]*data-name="Saludo">Hola slot<\/div>\s*<\/div>/);
});

test("HTML: los huérfanos no se exportan", () => {
  assert.doesNotMatch(exportHtml(doc, "c1"), /Texto huérfano/);
  assert.doesNotMatch(exportHtml(doc, { page: "p1" }), /Texto huérfano/);
});

test("HTML: el componente exporta su slot vacío, sin contenido de ninguna instancia", () => {
  const html = exportHtml(doc, "card");
  assert.match(html, /data-name="Cuerpo"><\/div>/);
  assert.doesNotMatch(html, /Hola slot/);
});

test("fuentes: las familias del contenido entran en documentGoogleHref y en el <head>; las huérfanas no", () => {
  const href = documentGoogleHref(doc) ?? "";
  assert.match(href, /family=Roboto:wght@500/);
  assert.doesNotMatch(href, /Lobster/);
  const html = exportHtml(doc, "c1");
  assert.match(html, /fonts\.googleapis\.com\/css2\?[^"]*family=Roboto:wght@500/);
  assert.doesNotMatch(html, /Lobster/);
});

test("sin slots: una instancia sin children exporta lo mismo que antes", () => {
  const plain = docWith([{ ...card, children: [card.children![0]] }, { id: "c1", type: "instance", ref: "card", x: 400, y: 0 }]);
  const html = exportHtml(plain, "c1");
  assert.match(html, /data-name="Título">Título<\/div>/);
  assert.equal(documentGoogleHref(plain), null);
});
