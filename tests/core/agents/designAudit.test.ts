import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { auditDesign } from "../../../src/core/agents/designAudit.ts";

function fixture(children: JavNode[]): JavDocument {
  const doc = starterDocument();
  doc.variables = {};
  doc.pages = [{ id: "page", name: "Página", background: "#ffffff", children }];
  return doc;
}
const text = (id: string, color: string, extra: Partial<JavNode> = {}): JavNode =>
  ({ id, type: "text", text: "Texto", color, fontSize: 16, width: 120, height: 30, ...extra });

test("audit: stored brand guide metadata is not an unused visual token", () => {
  const doc = fixture([]);
  doc.variables = { "brand.guide.encoding": { type: "string", value: "jav-style-uri-v1" }, "brand.guide.part0": { type: "string", value: "metadata" }, "unused.color": { type: "color", value: "#ffffff" } };
  assert.deepEqual(auditDesign(doc).findings.filter(f => f.kind === "unused-token").map(f => f.variable), ["unused.color"]);
});

test("audit: known WCAG ratios, large text threshold and source immutability", () => {
  const doc = fixture([
    { id: "black-frame", type: "frame", fill: "#000000", x: 0, width: 200, height: 100, children: [text("white", "#fff")] },
    { id: "gray-frame", type: "frame", fill: "#fff", x: 300, width: 200, height: 100, children: [text("gray", "#777")] },
    { id: "large-frame", type: "frame", fill: "#fff", x: 600, width: 200, height: 100, children: [text("large", "#777", { fontSize: 24 })] },
  ]);
  const before = JSON.stringify(doc);
  const result = auditDesign(doc);
  const contrast = result.findings.filter((f) => f.kind === "contrast");
  assert.equal(contrast.length, 1);
  assert.deepEqual(contrast[0].nodeIds, ["gray"]);
  assert.ok(Math.abs(contrast[0].ratio! - 4.478) < 0.002);
  assert.equal(contrast[0].requiredRatio, 4.5);
  assert.equal(result.summary.contrastChecked, 3);
  assert.equal(JSON.stringify(doc), before);
});

test("audit: resolves inherited modes and aliases, does not call indirect tokens unused", () => {
  const doc = fixture([{ id: "frame", type: "frame", fill: "$background", theme: { mode: "dark" }, children: [text("label", "$ink")] }]);
  doc.themes = [{ id: "mode", name: "Modo", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }];
  doc.variables = {
    background: { type: "color", value: "#fff", axis: "mode", values: { dark: "#000" } },
    ink: { type: "color", value: "$base", axis: "mode", values: { dark: "$light" } },
    base: { type: "color", value: "#000" },
    light: { type: "color", value: "#fff" },
    unused: { type: "number", value: 42 },
  };
  const result = auditDesign(doc);
  assert.equal(result.summary.contrastChecked, 1);
  assert.equal(result.findings.some((f) => f.kind === "contrast"), false);
  assert.deepEqual(result.findings.filter((f) => f.kind === "unused-token").map((f) => f.variable), ["unused"]);
});

test("audit: missing references are reported, literal dollar text is not a variable", () => {
  const doc = fixture([text("broken", "$missing", { text: "$not-a-token" })]);
  const result = auditDesign(doc);
  assert.deepEqual(result.findings.filter((f) => f.kind === "missing-token").map((f) => f.variable), ["missing"]);
  assert.equal(result.summary.contrastUnknown, 1);
  assert.equal(result.summary.contrastChecked, 0);
});

test("audit: complex paints, translucency and overlapping siblings are not certified", () => {
  const doc = fixture([
    { id: "gradient", type: "frame", fill: "linear-gradient(red, blue)", x: 0, width: 200, height: 100, children: [text("on-gradient", "#000")] },
    { id: "alpha", type: "frame", fill: "#fff", opacity: 0.5, x: 300, width: 200, height: 100, children: [text("on-alpha", "#000")] },
    { id: "overlap", type: "frame", fill: "#fff", x: 600, width: 200, height: 100, children: [
      { id: "paint", type: "rect", fill: "#000", width: 200, height: 100 }, text("on-sibling", "#000"),
    ] },
  ]);
  const result = auditDesign(doc);
  assert.equal(result.summary.contrastChecked, 0);
  assert.equal(result.summary.contrastUnknown, 3);
  assert.equal(result.findings.filter((f) => f.kind === "contrast-unknown").length, 3);
});

test("audit: scope keeps ancestor background, rejects invalid ids and ignores hidden subtrees", () => {
  const doc = fixture([{ id: "frame", type: "frame", fill: "#000", children: [text("chosen", "#fff"), text("hidden", "#000", { visible: false })] }]);
  doc.variables.unused = { type: "number", value: 1 };
  const result = auditDesign(doc, { ids: ["chosen"] });
  assert.equal(result.summary.nodes, 1);
  assert.equal(result.summary.contrastChecked, 1);
  assert.equal(result.findings.length, 0);
  assert.throws(() => auditDesign(doc, { ids: ["missing"] }), /no existe/);
  assert.throws(() => auditDesign(doc, { page: "missing" }), /no existe/);
  assert.equal(auditDesign(doc).summary.texts, 1);
});

test("audit: small text and image descriptions are actionable, not a claim about exported alt", () => {
  const doc = fixture([text("tiny", "#000", { fontSize: 9 }), { id: "image", type: "image", name: "Imagen", x: 400, width: 100, height: 100 }]);
  const result = auditDesign(doc);
  assert.ok(result.findings.some((f) => f.kind === "small-text" && f.nodeIds[0] === "tiny"));
  const finding = result.findings.find((f) => f.kind === "image-description")!;
  assert.match(finding.suggestion, /nombre|descripción/i);
  assert.ok(result.limitations.some((s) => /alt/i.test(s)));
});

test("audit: possible typography and near-color inconsistencies use cautious informational findings", () => {
  const doc = fixture([{ id: "stack", type: "frame", layout: "vertical", fill: "#fff", children: [
    text("a", "#222222", { name: "Precio", fontSize: 16 }),
    text("b", "#222222", { name: "Precio", fontSize: 16 }),
    text("c", "#232323", { name: "Precio", fontSize: 17 }),
  ] }]);
  const result = auditDesign(doc);
  assert.ok(result.findings.some((f) => f.kind === "typography-inconsistency" && f.severity === "info"));
  assert.ok(result.findings.some((f) => f.kind === "color-inconsistency" && f.severity === "info"));
});

test("audit: tokens in hidden nodes and alternate themes remain used", () => {
  const doc = fixture([text("hidden", "$dark", { visible: false })]);
  doc.variables = { dark: { type: "color", value: "$base" }, base: { type: "color", value: "#000" } };
  assert.equal(auditDesign(doc).findings.some((f) => f.kind === "unused-token"), false);
});

test("audit: bounded findings retain totals and disclose truncation", () => {
  const doc = fixture([{ id: "many", type: "frame", fill: "#fff", layout: "vertical", children:
    Array.from({ length: 510 }, (_, i) => text(`tiny-${i}`, "#eee", { fontSize: 9 })) }]);
  const result = auditDesign(doc);
  assert.equal(result.findings.length, 500);
  assert.equal(result.truncated, true);
  assert.equal(result.summary.errors, 510);
  assert.equal(result.summary.warnings, 510);
  assert.ok(result.limitations.some((s) => /500/.test(s)));
});

test("audit: invalid modes are ignored like the renderer, and override text is not a token", () => {
  const doc = fixture([text("label", "$ink", { theme: { mode: "missing" } })]);
  doc.themes = [{ id: "mode", name: "Modo", modes: [{ id: "light", name: "Claro" }] }];
  doc.variables.ink = { type: "color", value: "#000", axis: "mode", values: { missing: "#fff" } };
  const result = auditDesign(doc);
  assert.equal(result.findings.some((f) => f.kind === "contrast"), false);
  doc.pages[0].children = [{ id: "instance", type: "instance", overrides: { child: { text: "$price" } } }];
  assert.equal(auditDesign(doc).findings.some((f) => f.kind === "missing-token"), false);
});

test("audit: text outside its ancestor's painted bounds cannot use that background", () => {
  const doc = fixture([{ id: "small", type: "frame", fill: "#000", width: 100, height: 100,
    children: [text("outside", "#fff", { x: 200 })] }]);
  const result = auditDesign(doc);
  assert.equal(result.summary.contrastChecked, 0);
  assert.equal(result.summary.contrastUnknown, 1);
});
