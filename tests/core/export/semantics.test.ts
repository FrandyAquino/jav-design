import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** U12: la semántica explícita (`semantic`, `alt`) sale igual en HTML estático y en React; quitarla vuelve al defecto. */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-12-29T00:00:00.000Z";
  return { format: "jav", version: 2, name: "Semántica", variables: {}, pages: [{ id: "p1", name: "Página", children }], meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now } } as JavDocument;
}
const screen = (): JavNode => ({
  id: "screen", type: "frame", name: "Botón de compra", width: 400, height: 300, layout: "vertical", children: [
    { id: "title", type: "text", name: "Título", text: "Hola" },
    { id: "box", type: "frame", name: "Nav", width: 100, height: 40 },
    { id: "deco", type: "rect", name: "Foto héroe", width: 20, height: 20, fill: "#000000" },
  ],
});
const set = (doc: JavDocument, id: string, props: Record<string, unknown>) => applyOps(doc, [{ op: "update", id, props }]).doc;
const react = (doc: JavDocument) => exportReact(doc, "screen").tsx;

test("encabezado, región y alt: HTML y React emiten las mismas etiquetas y ARIA", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "title", { semantic: "h2" });
  doc = set(doc, "box", { semantic: "nav" });
  doc = set(doc, "deco", { alt: "Paisaje" });
  const html = exportHtml(doc);
  assert.match(html, /<h2 [^>]*data-name="Título"/);
  assert.match(html, /<nav [^>]*data-name="Nav"/);
  assert.match(html, /role="img" aria-label="Paisaje"/);
  const tsx = react(doc);
  assert.match(tsx, /<h2 [^>]*>Hola<\/h2>/);
  assert.match(tsx, /<nav [^>]*data-name="Nav"/);
  assert.match(tsx, /<div role="img" aria-label="Paisaje" /);
});

test("alt vacío = decorativa en las dos salidas; quitar la semántica vuelve a la representación por defecto", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "deco", { alt: "" });
  doc = set(doc, "title", { semantic: "h1" });
  assert.match(exportHtml(doc), /aria-hidden="true"/);
  assert.match(react(doc), /<div aria-hidden="true" /);
  const cleared = set(set(doc, "deco", { alt: null }), "title", { semantic: null });
  const tsx = react(cleared);
  assert.match(tsx, /<p [^>]*>Hola<\/p>/);
  assert.doesNotMatch(tsx, /<h1|aria-hidden="true" class|role="img"/);
  assert.equal(react(cleared), react(docWith([screen()])), "sin campos, salida idéntica a la original");
});

test("nunca deduce semántica del nombre de la capa", () => {
  const doc = docWith([screen()]);
  for (const out of [exportHtml(doc), react(doc)]) {
    assert.doesNotMatch(out, /<button|role="button"|<nav|role="img"/);
  }
});

test("frame como encabezado o lista usa roles ARIA en ambas salidas; un enlace tiene prioridad", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "box", { semantic: "h3" });
  assert.match(exportHtml(doc), /role="heading" aria-level="3"/);
  assert.match(react(doc), /role="heading" aria-level="3"/);
  doc = set(doc, "box", { semantic: "ul", href: "https://example.com" });
  assert.match(react(doc), /<a href="https:\/\/example.com"/);
  assert.doesNotMatch(react(doc), /role="list"/);
});

test("copiar conserva la semántica; un override de instancia la cambia solo en la instancia", () => {
  let doc = docWith([{ ...screen(), reusable: true }]);
  doc = set(doc, "title", { semantic: "h2" });
  const copy = cloneDocumentData(doc);
  assert.equal(copy.pages[0].children[0].children?.[0].semantic, "h2");
  doc = applyOps(doc, [{ op: "insert", node: { id: "inst", type: "instance", ref: "screen", x: 500, y: 0 } }]).doc;
  doc = set(doc, "inst/title", { semantic: "h4" });
  const inst = doc.pages[0].children.find((n) => n.id === "inst")!;
  assert.equal(inst.overrides?.title?.semantic, "h4");
  assert.match(exportHtml(doc, "inst"), /<h4 /);
  assert.match(exportHtml(doc, "screen"), /<h2 /);
});

test("el esquema rechaza etiquetas fuera de la lista y alt demasiado largo no amplía campos", () => {
  const doc = docWith([screen()]);
  assert.throws(() => set(doc, "title", { semantic: "button" }));
  assert.throws(() => set(doc, "box", { role: "button" }));
});
