import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../../../src/core/model/types.ts";
import {
  availableWeights,
  fontSource,
  hasItalic,
  textSizing,
  textSizingPatch,
  usedFonts,
  WEIGHT_NAMES,
} from "../../../src/core/render/typography.ts";

const MODO: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };
const woff2 = "d09GMgAA";

function doc(children: JavNode[], variables: Record<string, Variable> = {}, extra: Partial<JavDocument> = {}): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables,
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
    ...extra,
  };
}

const acme = {
  "f-000000000001": { family: "Acme Sans", weight: 400, style: "normal" as const, format: "woff2" as const, data: woff2 },
  "f-000000000002": { family: "Acme Sans", weight: 700, style: "italic" as const, format: "woff2" as const, data: woff2 },
  "f-000000000003": { family: "Roboto", weight: 300, style: "normal" as const, format: "woff2" as const, data: woff2 },
};

test("textSizing en los tres modos y casos raros", () => {
  assert.equal(textSizing({}), "auto-width");
  assert.equal(textSizing({ width: "hug", height: "hug" }), "auto-width");
  assert.equal(textSizing({ width: 200 }), "auto-height");
  assert.equal(textSizing({ width: "fill", height: "hug" }), "auto-height");
  assert.equal(textSizing({ width: 200, height: 40 }), "fixed");
  assert.equal(textSizing({ width: "hug", height: 40 }), "fixed");
  assert.equal(textSizing({ width: "fill", height: "fill" }), "fixed");
});

test("textSizingPatch desde cada modo hacia los demás", () => {
  const m = { w: 123.4, h: 56.6 };
  assert.deepEqual(textSizingPatch({ width: 200, height: 40 }, "auto-width", m), { width: null, height: null });
  assert.deepEqual(textSizingPatch({}, "auto-height", m), { width: 123, height: null });
  assert.deepEqual(textSizingPatch({}, "fixed", m), { width: 123, height: 57 });
  assert.deepEqual(textSizingPatch({ width: 200 }, "fixed", m), { width: 200, height: 57 });
  assert.deepEqual(textSizingPatch({ width: 200, height: 40 }, "auto-height", m), { width: 200, height: null });
  assert.deepEqual(textSizingPatch({ width: "fill" }, "fixed", m), { width: "fill", height: 57 });
  assert.deepEqual(textSizingPatch({ width: "fill", height: 40 }, "auto-height", m), { width: "fill", height: null });
});

test("fontSource: documento tapa a Google, Inter por defecto, desconocida = sistema", () => {
  const d = doc([], { titulo: { type: "string", value: "Playfair Display" } }, { fonts: acme });
  assert.equal(fontSource(d, undefined), "default");
  assert.equal(fontSource(d, "Inter"), "default");
  assert.equal(fontSource(d, "acme sans"), "document");
  assert.equal(fontSource(d, "Roboto"), "document");
  assert.equal(fontSource(doc([]), "Roboto"), "google");
  assert.equal(fontSource(d, "$titulo"), "google");
  assert.equal(fontSource(d, "Helvetica Neue"), "system");
});

test("availableWeights y hasItalic de Google, propia y sistema", () => {
  const d = doc([], {}, { fonts: acme });
  assert.deepEqual(availableWeights(d, "Acme Sans"), [400, 700]);
  assert.deepEqual(availableWeights(d, "Roboto"), [300]);
  assert.deepEqual(availableWeights(doc([]), "Roboto"), [100, 200, 300, 400, 500, 600, 700, 800, 900]);
  assert.deepEqual(availableWeights(doc([]), "Lobster"), [400]);
  assert.deepEqual(availableWeights(doc([]), "Helvetica Neue"), [100, 200, 300, 400, 500, 600, 700, 800, 900]);
  assert.deepEqual(availableWeights(doc([]), undefined), availableWeights(doc([]), "Inter"));
  assert.equal(hasItalic(d, "Acme Sans"), true);
  assert.equal(hasItalic(d, "Roboto"), false);
  assert.equal(hasItalic(doc([]), "Lobster"), false);
  assert.equal(hasItalic(doc([]), "Roboto"), true);
  assert.equal(hasItalic(doc([]), "Helvetica Neue"), true);
  assert.equal(WEIGHT_NAMES[700], "Negrita");
});

test("usedFonts recorre instancias, overrides y $variables con modos", () => {
  const d = doc(
    [
      {
        id: "card", type: "frame", reusable: true, children: [
          { id: "card-title", type: "text", text: "T", fontFamily: "$titulo", fontWeight: 700 },
          { id: "card-body", type: "text", text: "B", fontFamily: "Lato", fontStyle: "italic" },
        ],
      },
      { id: "inst", type: "instance", ref: "card", theme: { modo: "oscuro" }, overrides: { "card-body": { fontFamily: "Roboto", fontWeight: "$peso" } } },
      { id: "plain", type: "text", text: "x" },
    ],
    {
      titulo: { type: "string", value: "Playfair Display", axis: "modo", values: { oscuro: "Lobster" } },
      peso: { type: "number", value: 500 },
    },
    { themes: [MODO] },
  );
  const all = usedFonts(d);
  assert.deepEqual([...all.keys()].sort(), ["Inter", "Lato", "Lobster", "Playfair Display", "Roboto"]);
  assert.deepEqual([...all.get("Playfair Display")!.weights], [700]);
  assert.deepEqual([...all.get("Lobster")!.weights], [700]);
  assert.equal(all.get("Lato")!.italic, true);
  assert.deepEqual([...all.get("Roboto")!.weights], [500]);
  assert.equal(all.get("Roboto")!.italic, true);
  assert.deepEqual([...all.get("Inter")!.weights], [400]);
  assert.equal(usedFonts(d), all, "memoizado por documento");

  const inst = usedFonts(d, ["inst"]);
  assert.deepEqual([...inst.keys()].sort(), ["Lobster", "Roboto"]);
  assert.deepEqual([...usedFonts(d, ["inst/card-title"]).keys()], ["Lobster"]);
  assert.deepEqual([...usedFonts(d, ["page-1"]).keys()].sort(), [...all.keys()].sort());
  assert.equal(usedFonts(d, ["nada"]).size, 0);
});
