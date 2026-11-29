import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { auditDesign } from "../../../src/core/agents/designAudit.ts";
import { isGlyphLabel, nearAlignedGroups, radiusKey, spacingSeverity, SPACING_SCALE, TOUCH_MIN } from "../../../src/core/agents/designAuditRules.ts";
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
  // Una columna (sin solaparse): las capas superpuestas se colocan una respecto de otra y no cuentan.
  const stair = Array.from({ length: 10 }, (_, i) => rect(`s${i}`, i * 3, { y: i * 40 }));
  const groups = nearAlignedGroups(stair);
  assert.ok(groups.every((g) => g.delta <= 3), JSON.stringify(groups));
  assert.ok(groups.length >= 2);
  assert.deepEqual(nearAlignedGroups([rect("a", 24), rect("b", 26, { y: 40 }), rect("c", 24, { y: 80 }), rect("d", 200)]), [{ ids: ["a", "c", "b"], delta: 2 }]);
  assert.deepEqual(nearAlignedGroups([rect("a", 0), rect("b", 0, { y: 40 })]), []);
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

// Ajustes medidos con scripts/eval-design.ts: cada uno silencia un falso positivo de los kits propios sin tapar el caso real.
test("audit rules: micro-ajustes, rejilla de 8 gruesa y trazo interior en el padding", () => {
  assert.equal(spacingSeverity(1), "info");
  assert.equal(spacingSeverity(3), "info");
  assert.equal(spacingSeverity(72), "info");
  assert.equal(spacingSeverity(13), "warning");
  assert.equal(spacingSeverity(14), "warning", "14 no está en la rejilla de 4");
  assert.equal(spacingSeverity(44), "warning", "por debajo de 48 la escala sigue siendo estricta");
  assert.equal(spacingSeverity(5, 1), null, "5 con trazo de 1 se percibe 4");
  assert.equal(spacingSeverity(7, 1), "info", "6 percibido es un valor suave");
  assert.equal(spacingSeverity(13, 2), "warning");
  // El trazo compensa el padding, nunca el gap.
  const doc = fixture([{ id: "ctl", type: "frame", layout: "horizontal", gap: 5, padding: 5, stroke: { color: "#000", width: 1 }, width: 200, height: 40 }]);
  const found = kinds(doc, "spacing-off-scale");
  assert.deepEqual(found.map((f) => [f.value, f.severity]), [[5, "warning"]]);
});

test("audit rules: texto de glifo informativo; texto corrido pequeño sigue advirtiendo", () => {
  assert.equal(isGlyphLabel("JV"), true);
  assert.equal(isGlyphLabel("⌘K"), true);
  assert.equal(isGlyphLabel("Tab"), true);
  assert.equal(isGlyphLabel("Estado"), false);
  assert.equal(isGlyphLabel("a b"), false);
  const doc = fixture([{ id: "f", type: "frame", fill: "#fff", width: 400, height: 200, children: [
    { id: "ini", type: "text", text: "JV", color: "#000", fontSize: 9, width: 20, height: 12 },
    { id: "cap", type: "text", text: "Latencia p95", color: "#000", fontSize: 11, y: 40, width: 120, height: 16 },
  ] }]);
  assert.deepEqual(kinds(doc, "small-text").map((f) => [f.nodeIds[0], f.severity]), [["cap", "warning"], ["ini", "info"]]);
});

test("audit rules: versales con tracking y teclas son rótulos compactos; el texto corrido de 11 px sigue advirtiendo", () => {
  const doc = fixture([{ id: "f", type: "frame", fill: "#fff", width: 400, height: 300, children: [
    { id: "caps", type: "text", text: "Latencia p95", textTransform: "uppercase", letterSpacing: 0.6, color: "#000", fontSize: 11, width: 120, height: 16 },
    { id: "caps-sin-tracking", type: "text", text: "Latencia p95", textTransform: "uppercase", color: "#000", fontSize: 11, y: 30, width: 120, height: 16 },
    { id: "caps-9", type: "text", text: "Latencia", textTransform: "uppercase", letterSpacing: 0.6, color: "#000", fontSize: 9, y: 60, width: 120, height: 16 },
    { id: "kbd", type: "frame", name: "Kbd", y: 90, width: 48, height: 20, children: [{ id: "kbd-t", type: "text", text: "Intro", color: "#000", fontSize: 11, width: 40, height: 16 }] },
    { id: "nota", type: "frame", name: "Nota", y: 120, width: 300, height: 20, children: [{ id: "nota-t", type: "text", text: "deploy api-gateway iniciado", color: "#000", fontSize: 11, width: 280, height: 16 }] },
  ] }]);
  const severities = Object.fromEntries(kinds(doc, "small-text").map((f) => [f.nodeIds[0], f.severity]));
  assert.deepEqual(severities, { caps: "info", "caps-sin-tracking": "warning", "caps-9": "warning", "kbd-t": "info", "nota-t": "warning" });
});

test("audit rules: radios resueltos, píldoras equivalentes, reflejos y capas sin pintura", () => {
  const doc = fixture([]);
  doc.variables = { "radius.pill": { type: "number", value: 999 } };
  const modes = {};
  const box = (radius: JavNode["radius"], extra: Partial<JavNode> = {}): JavNode => ({ id: "x", type: "frame", fill: "#eee", width: 40, height: 40, radius, ...extra });
  assert.equal(radiusKey(doc, box("$radius.pill"), modes), radiusKey(doc, box(9999), modes));
  assert.equal(radiusKey(doc, box(12), modes), "12");
  assert.equal(radiusKey(doc, box([10, 0, 0, 10]), modes), radiusKey(doc, box([0, 10, 10, 0]), modes));
  assert.notEqual(radiusKey(doc, box([10, 0, 0, 10]), modes), radiusKey(doc, box([10, 10, 0, 0]), modes));
  assert.equal(radiusKey(doc, box(999, { fill: undefined }), modes), null, "un hueco sin pintura no muestra su radio");
  // Hermanos con radio real distinto siguen saliendo.
  const real = fixture([{ id: "s", type: "frame", width: 600, height: 200, children: [box(8, { id: "a" }), box(12, { id: "b", x: 100 })] }]);
  assert.equal(kinds(real, "radius-inconsistency").length, 1);
});

test("audit rules: casi-alineación ignora marcadores y capas superpuestas, no columnas reales", () => {
  assert.deepEqual(nearAlignedGroups([rect("p1", 40, { width: 8, height: 8 }), rect("p2", 41, { y: 40, width: 8, height: 8 })]), []);
  assert.deepEqual(nearAlignedGroups([rect("avatar", 0, { width: 40, height: 40 }), rect("badge", 1, { y: 28, width: 14, height: 14 })]), []);
  assert.deepEqual(nearAlignedGroups([rect("a", 40), rect("b", 42, { y: 80 })]).map((g) => g.delta), [2]);
});

test("audit: la hoja de componentes no cuenta como pantalla para escala tipográfica ni radios", () => {
  const texts = [12, 13, 14, 16, 18, 20, 24].map((size, i): JavNode => ({ id: `t${i}`, type: "text", text: "x", color: "#000", fontSize: size, width: 100, height: 30, y: i * 40 }));
  const sheet = fixture([{ id: "sheet", type: "frame", fill: "#fff", width: 800, height: 800, children: [{ id: "cmp", type: "frame", reusable: true, width: 400, height: 400, children: texts }] }]);
  assert.equal(kinds(sheet, "type-scale").length, 0);
  const screen = fixture([{ id: "screen", type: "frame", fill: "#fff", width: 800, height: 800, children: texts }]);
  assert.equal(kinds(screen, "type-scale").length, 1);
});

test("audit: un frame sin hijos recortado es decorativo; con contenido sigue advirtiendo", () => {
  const doc = fixture([{ id: "clip", type: "frame", clip: true, width: 200, height: 100, children: [
    { id: "glow", type: "frame", fill: "#eee", x: -40, y: 0, width: 120, height: 60 },
    { id: "row", type: "frame", fill: "#eee", x: 150, y: 0, width: 120, height: 60, children: [{ id: "row-t", type: "text", text: "Hola", color: "#000", width: 60, height: 20 }] },
  ] }]);
  assert.deepEqual(kinds(doc, "clipped-content").map((f) => [f.nodeIds[0], f.severity]).sort(), [["glow", "info"], ["row", "warning"]]);
});
