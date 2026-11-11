import assert from "node:assert/strict";
import { test } from "node:test";
import { exportCode, type CodeFormat } from "../../../src/core/export/code.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact, exportReactMany } from "../../../src/core/export/exportReact.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

// Canario sin caracteres que un exportador escaparía: si aparece, aparece tal cual.
const CANARY = "CANARIO_NOTAS_7f3a91";

function slides(): JavDocument {
  const doc = blankDocument("Deck");
  const page = doc.pages[0]!;
  page.children.push(
    {
      id: "s1", type: "frame", name: "Portada", x: 0, y: 0, width: 640, height: 360, fill: "#ffffff", layout: "vertical",
      speakerNotes: `${CANARY} primera\n\tcon tabulador`,
      children: [
        { id: "s1-title", type: "text", text: "Hola" },
        // Un frame anidado también puede conservar notas (dejó de ser raíz); tampoco se exportan.
        { id: "s1-box", type: "frame", width: 40, height: 40, speakerNotes: `${CANARY} anidada` },
      ],
    },
    { id: "s2", type: "frame", name: "Cierre", x: 0, y: 500, width: 640, height: 360, speakerNotes: `${CANARY} segunda` },
  );
  return doc;
}

const FORMATS: CodeFormat[] = ["react-tailwind", "html-tailwind", "html-css"];

test("speakerNotes no aparece en exportHtml (nodo y página)", () => {
  const doc = slides();
  const pageId = doc.pages[0]!.id;
  assert.ok(!exportHtml(doc, "s1").includes(CANARY));
  assert.ok(!exportHtml(doc, { page: pageId }).includes(CANARY));
  assert.ok(!exportHtml(doc).includes(CANARY));
});

test("speakerNotes no aparece en exportReact ni exportReactMany", () => {
  const doc = slides();
  const one = exportReact(doc, "s1");
  assert.ok(!JSON.stringify(one).includes(CANARY));
  const many = exportReactMany(doc, { ids: ["s1", "s2"] });
  assert.ok(!JSON.stringify(many).includes(CANARY));
});

test("speakerNotes no aparece en exportCode con ningún formato ni opción", () => {
  const doc = slides();
  const pageId = doc.pages[0]!.id;
  for (const format of FORMATS) {
    for (const target of [{ ids: ["s1", "s2"] }, { page: pageId }]) {
      for (const fullDocument of [false, true]) {
        for (const layerAttrs of ["none", "names", "ids"] as const) {
          const out = exportCode(doc, target, format, { fullDocument, layerAttrs });
          assert.ok(!JSON.stringify(out).includes(CANARY), `${format} ${JSON.stringify(target)} full=${fullDocument} ${layerAttrs}`);
        }
      }
    }
  }
});

test("con y sin speakerNotes sale exactamente la misma exportación", () => {
  const doc = slides();
  const plain = slides();
  for (const n of [plain.pages[0]!.children[0]!, plain.pages[0]!.children[1]!, plain.pages[0]!.children[0]!.children![1]!]) delete n.speakerNotes;
  assert.equal(exportHtml(doc, "s1"), exportHtml(plain, "s1"));
  assert.equal(exportReact(doc, "s1").tsx, exportReact(plain, "s1").tsx);
  for (const format of FORMATS) assert.deepEqual(exportCode(doc, { ids: ["s1"] }, format), exportCode(plain, { ids: ["s1"] }, format));
});
