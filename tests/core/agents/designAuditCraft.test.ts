import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { auditDesign } from "../../../src/core/agents/designAudit.ts";
import { nearAlignedGroups, SPACING_SCALE, TOUCH_MIN } from "../../../src/core/agents/designAuditRules.ts";
import * as scale from "../../../src/core/agents/designScale.ts";

function fixture(children: JavNode[]): JavDocument {
  const doc = starterDocument();
  doc.variables = {};
  doc.pages = [{ id: "page", name: "Página", background: "#ffffff", children }];
  return doc;
}
const kinds = (doc: JavDocument, kind: string) => auditDesign(doc).findings.filter((f) => f.kind === kind);
const rect = (id: string, x: number, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "rect", x, y: 0, width: 50, height: 20, ...extra });

test("audit rules: la escala reexportada es la compartida", () => {
  assert.equal(SPACING_SCALE, scale.SPACING_SCALE);
  assert.equal(TOUCH_MIN, scale.TOUCH_MIN);
});

test("audit: el contenido real de un slot se audita como capa concreta (instancias expandidas, literales y espaciado)", () => {
  const color = (n: number) => ({ type: "color" as const, value: `#${n.toString(16).padStart(2, "0").repeat(3)}` });
  const doc = fixture([
    { id: "button", type: "frame", reusable: true, name: "Button", fill: "#ffffff", width: 120, height: 32, children: [{ id: "button-label", type: "text", text: "OK", color: "#cccccc", fontSize: 10, width: 100, height: 20 }] },
    { id: "card", type: "frame", reusable: true, name: "Card", fill: "#ffffff", width: 300, height: 300, layout: "vertical", children: [
      { id: "card-body", type: "frame", name: "Cuerpo", width: 300, height: 200, layout: "vertical", slot: {}, children: [] },
    ] },
    { id: "screen", type: "frame", width: 800, height: 600, x: 500, fill: "#ffffff", children: [
      { id: "card-inst", type: "instance", ref: "card", children: [
        { id: "slot-btn", type: "instance", ref: "button", slotOf: "card-body" },
        { id: "slot-box", type: "frame", layout: "vertical", padding: 13, width: 200, height: 40, slotOf: "card-body", children: [
          { id: "slot-text", type: "text", text: "Hola", color: "#333", fontSize: 16, width: 100, height: 20 },
        ] },
      ] },
    ] },
  ]);
  doc.variables = { a: color(0x11), b: color(0x22), c: color(0xee) };
  const result = auditDesign(doc);
  assert.equal(result.summary.instancesExpanded, 2, "la tarjeta y el botón de su slot");
  const of = (kind: string) => result.findings.filter((f) => f.kind === kind).flatMap((f) => f.nodeIds);
  assert.ok(of("spacing-off-scale").includes("slot-box"));
  assert.ok(of("literal-instead-of-token").includes("slot-text"));
  // Contraste del botón del slot: se expandió, no quedó sin evaluar.
  assert.ok(of("contrast").includes("slot-btn/button-label"));
  assert.equal(of("instance-unchecked").length, 0);
});

test("audit rules: casi-alineación medida desde el primer borde, sin encadenar escaleras", () => {
  const stair = Array.from({ length: 10 }, (_, i) => rect(`s${i}`, i * 3));
  const groups = nearAlignedGroups(stair);
  assert.ok(groups.every((g) => g.delta <= 3), JSON.stringify(groups));
  assert.ok(groups.length >= 2);
  assert.deepEqual(nearAlignedGroups([rect("a", 24), rect("b", 26), rect("c", 24), rect("d", 200)]), [{ ids: ["a", "c", "b"], delta: 2 }]);
  assert.deepEqual(nearAlignedGroups([rect("a", 0), rect("b", 0)]), []);
});

test("audit: desborde de auto layout cuenta hijos transparentes y basta un único hijo", () => {
  const row = (children: JavNode[]): JavNode => ({ id: "row", type: "frame", layout: "horizontal", gap: 8, width: 100, height: 40, children });
  assert.equal(kinds(fixture([row([rect("a", 0, { width: 60 }), rect("b", 0, { width: 60, opacity: 0 })])]), "clipped-content").length, 1);
  assert.deepEqual(kinds(fixture([row([rect("wide", 0, { width: 140 })])]), "clipped-content").map((f) => [f.nodeIds[0], f.value]), [["row", 40]]);
  assert.equal(kinds(fixture([row([rect("a", 0, { width: 60 }), rect("b", 0, { width: 60, visible: false })])]), "clipped-content").length, 0);
  assert.equal(kinds(fixture([row([rect("a", 0, { width: 60 }), rect("b", 0, { width: 60, absolute: true })])]), "clipped-content").length, 0);
});

test("audit: la sugerencia de escala tipográfica sale de TYPE_SCALE", () => {
  const texts = [12, 13, 14, 16, 18, 20, 24].map((size, i): JavNode => ({ id: `t${i}`, type: "text", text: "x", color: "#000", fontSize: size, width: 100, height: 30, y: i * 40 }));
  const doc = fixture([{ id: "root", type: "frame", fill: "#fff", width: 800, height: 800, children: texts }]);
  const found = kinds(doc, "type-scale").find((f) => f.value === 7)!;
  assert.ok(found.suggestion.includes(scale.TYPE_SCALE.join("/")));
});
