import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { auditDesign } from "../../../src/core/agents/designAudit.ts";
import { alternateModes, MAX_ALTERNATE_MODES } from "../../../src/core/agents/designAuditModes.ts";

const MODE = [{ id: "mode", name: "Modo", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }];

function themed(children: JavNode[], variables: JavDocument["variables"]): JavDocument {
  const doc = starterDocument();
  doc.themes = MODE.map((a) => ({ ...a, modes: [...a.modes] }));
  doc.variables = variables;
  doc.pages = [{ id: "page", name: "Página", background: "#ffffff", children }];
  return doc;
}
const label = (id: string, color: string): JavNode => ({ id, type: "text", text: "Texto", color, fontSize: 16, width: 120, height: 30 });
const contrast = (doc: JavDocument) => auditDesign(doc).findings.filter((f) => f.kind === "contrast");

test("auditoría por modos: un texto que solo falla en Oscuro se informa con el modo", () => {
  const doc = themed([{ id: "card", type: "frame", fill: "$surface", width: 200, height: 100, children: [label("cta", "$ink")] }], {
    surface: { type: "color", value: "#ffffff", axis: "mode", values: { dark: "#1a1a1a" } },
    // En oscuro el texto se queda gris medio: 3,0:1 aprox. sobre #1a1a1a.
    ink: { type: "color", value: "#111111", axis: "mode", values: { dark: "#5c5c5c" } },
  });
  const before = JSON.stringify(doc);
  const found = contrast(doc);
  assert.equal(found.length, 1);
  assert.equal(found[0].mode, "Modo · Oscuro");
  assert.match(found[0].message, /^En Modo · Oscuro: Contraste/);
  assert.deepEqual(found[0].nodeIds, ["cta"]);
  const audit = auditDesign(doc);
  assert.equal(audit.summary.byKind.contrast, 1);
  assert.ok(audit.summary.errors >= 1);
  assert.ok(audit.limitations.some((s) => /«Modo · Oscuro»/.test(s)));
  assert.deepEqual(audit.findings.map((f) => f.id), audit.findings.map((_, i) => `audit-${i + 1}`));
  assert.equal(audit.findings[0].kind, "contrast", "los errores de otro modo van antes que avisos e info");
  assert.equal(JSON.stringify(doc), before);
});

test("auditoría por modos: el mismo fallo con los mismos colores no se duplica; un frame fijado no cambia de modo", () => {
  const same = themed([{ id: "f", type: "frame", fill: "#ffffff", width: 200, height: 100, children: [label("gray", "#999999")] }], {});
  assert.equal(contrast(same).length, 1);
  assert.equal(contrast(same)[0].mode, undefined);

  const pinned = themed([{ id: "f", type: "frame", fill: "$surface", theme: { mode: "light" }, width: 200, height: 100, children: [label("t", "$ink")] }], {
    surface: { type: "color", value: "#ffffff", axis: "mode", values: { dark: "#1a1a1a" } },
    ink: { type: "color", value: "#111111", axis: "mode", values: { dark: "#5c5c5c" } },
  });
  assert.equal(contrast(pinned).length, 0);
});

test("auditoría por modos: sin ejes no hay pasadas extra; con muchos modos se acota", () => {
  const plain = starterDocument();
  plain.themes = [];
  assert.deepEqual(alternateModes(plain).modes, []);
  const many = starterDocument();
  many.themes = [
    { id: "a", name: "A", modes: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, name: `A${i}` })) },
    { id: "b", name: "B", modes: Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, name: `B${i}` })) },
  ];
  const alt = alternateModes(many);
  assert.equal(alt.modes.length, MAX_ALTERNATE_MODES);
  assert.equal(alt.omitted, 8 - MAX_ALTERNATE_MODES);
  assert.equal(alt.combined, true);
  assert.deepEqual(alt.modes[0].modes, { a: "a1", b: "b0" });
});
