import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { versionCode, versionPreview } from "../../../../src/editor/features/history/versionPreview.ts";

test("la comparación visual reutiliza la geometría y escapa contenido sin habilitar scripts ni red", () => {
  const doc = blankDocument("<img src=x onerror=alert(1)>");
  const page = doc.pages[0];
  page.children = [{ id: "frame", type: "frame", x: 20, y: 30, width: 300, height: 200, fill: "#ff0000", children: [{ id: "text", type: "text", text: "<script>alert(1)</script>" }] }];
  const original = JSON.stringify(doc);
  const html = versionPreview(doc, page.id, () => null, 0.5);
  assert.match(html, /width:300px/);
  assert.match(html, /height:200px/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /img-src data:/);
  assert.match(html, /<main inert>/);
  assert.doesNotMatch(html, /<script|<img src=x|<link /);
  assert.equal(JSON.stringify(doc), original);
});

test("código y vista explican páginas que solo existen en una versión", () => {
  const doc = blankDocument("Base");
  assert.match(versionPreview(doc, "absent", () => null, 0.5), /no existe en esta versión/);
  assert.match(versionCode(doc, "absent", () => null), /no existe en esta versión/);
  doc.pages[0].children = [{ id: "frame", type: "frame", width: 300, height: 200 }];
  assert.match(versionCode(doc, doc.pages[0].id, () => null), /export function Frame/);
});

test("una página vacía se explica en su lado y el fondo es el de esa versión", () => {
  const doc = blankDocument("Base"), id = doc.pages[0].id;
  assert.match(versionPreview(doc, id, () => null, 0.5), /está vacía en esta versión/);
  assert.match(versionCode(doc, id, () => null), /está vacía en esta versión/);
  doc.variables = { fondo: { type: "color", value: "#101010" } };
  doc.pages[0].background = "$fondo";
  assert.match(versionPreview(doc, id, () => null, 0.5), /background:#101010\}/);
  doc.pages[0].background = "#eeeeee";
  assert.match(versionPreview(doc, id, () => null, 0.5), /background:#eeeeee\}/);
});
