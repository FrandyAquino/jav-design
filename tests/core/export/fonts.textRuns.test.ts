import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { documentFontUsage, googleEntries, googleHref } from "../../../src/core/export/fonts.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const withNodes = (...children: JavNode[]): JavDocument => {
  const doc = blankDocument("Fuentes por tramo");
  doc.pages[0]!.children = children;
  return doc;
};
const usage = (doc: JavDocument, family = "Lora") => {
  const use = documentFontUsage(doc).get(family)!;
  return { normal: [...use.normal].sort(), italic: [...use.italic].sort() };
};
const lora = (props: Partial<JavNode>): JavNode => ({ id: "t", type: "text", text: "uno dos tres", fontFamily: "Lora", fontWeight: 400, ...props });

test("los tramos en negrita y cursiva piden sus caras", () => {
  assert.deepEqual(usage(withNodes(lora({}))), { normal: [400], italic: [] });
  assert.deepEqual(usage(withNodes(lora({ textRuns: [{ start: 0, end: 3, bold: true }, { start: 4, end: 7, italic: true }] }))), { normal: [400, 700], italic: [400] });
  assert.deepEqual(usage(withNodes(lora({ textRuns: [{ start: 0, end: 3, bold: true, italic: true }] }))), { normal: [400], italic: [700] });
});

test("un tramo hereda del nodo lo que no marca y puede quitarlo", () => {
  const doc = withNodes(lora({ fontWeight: 600, fontStyle: "italic", textRuns: [{ start: 0, end: 3, italic: false }, { start: 4, end: 7, bold: false }] }));
  assert.deepEqual(usage(doc), { normal: [600], italic: [400, 600] });
});

test("los tramos de un override de instancia también cuentan", () => {
  const doc = withNodes(
    { id: "c", type: "frame", reusable: true, children: [lora({})] },
    { id: "i", type: "instance", ref: "c", overrides: { t: { text: "nuevo", textRuns: [{ start: 0, end: 5, bold: true }] } } },
  );
  assert.deepEqual(usage(doc), { normal: [400, 700], italic: [] });
});

test("la hoja de Google de la exportación incluye las caras de los tramos", () => {
  const doc = withNodes(lora({ textRuns: [{ start: 0, end: 3, bold: true, italic: true }] }));
  const href = googleHref(googleEntries(doc, documentFontUsage(doc), { skipDefault: true }))!;
  assert.match(href, /Lora:ital,wght@/);
  assert.match(href, /1,700/);
  assert.match(exportHtml(doc, "t"), /1,700/);
});
