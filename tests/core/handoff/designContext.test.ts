import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { designSource } from "../../../src/core/handoff/designContext.ts";
import type { JavNode } from "../../../src/core/model/types.ts";

test("solo se ofrecen las caras propias elegidas por estilo y peso, incluido el rango variable y la reserva", () => {
  const doc = blankDocument("Tipografía");
  const face = { family: "Prueba", format: "woff2", style: "normal", weight: 400, data: "d09GMg==" } as const;
  doc.fonts = {
    regular: face,
    variable: { ...face, weight: 600, weightRange: [600, 900] },
    italic: { ...face, style: "italic" },
  };
  const page = doc.pages[0]!;
  const label: JavNode = { id: "label", type: "text", fontFamily: face.family, fontWeight: 400, text: "Hola" };
  const frame: JavNode = { id: "frame", type: "frame", children: [label] };
  page.children = [frame];
  const ids = () => Object.keys(designSource(doc, frame, page.id).source.fonts!);
  assert.deepEqual(ids(), ["regular"]);
  label.fontWeight = 700;
  assert.deepEqual(ids(), ["variable"]);
  label.fontStyle = "italic";
  assert.deepEqual(ids(), ["italic"]);
  delete doc.fonts.italic;
  assert.deepEqual(ids(), ["variable"]);
});
