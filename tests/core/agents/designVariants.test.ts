import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { planResizeDesign, planLocalization, textFitWarnings } from "../../../src/core/agents/designVariants.ts";

function fixture() {
  const doc = starterDocument();
  doc.pages[0]!.children = [{ id: "source", type: "frame", name: "Oferta", width: 400, height: 200, children: [
    { id: "title", type: "text", text: "Una oferta", x: 20, y: 20, width: 200, height: 40, fontSize: 20 },
    { id: "photo", type: "image", x: 250, y: 50, width: 100, height: 100, src: "https://example.com/photo.png", fit: "contain" },
  ] }];
  return doc;
}

test("resize scales implicit numeric renderer sizes without fixing hug dimensions", () => {
  const doc = fixture();
  doc.pages[0]!.children[0]!.children = [
    { id: "implicit-icon", type: "icon" },
    { id: "implicit-shape", type: "rect" },
    { id: "implicit-image", type: "image", src: "https://example.com/photo.png" },
    { id: "implicit-text", type: "text", text: "Hug" },
  ];
  const plan = planResizeDesign(doc, "source", [{ name: "Half", width: 200, height: 100 }]);
  const result = applyOps(doc, plan.ops);
  const children = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node.children!;
  assert.equal(children[0]!.width, 12); assert.equal(children[0]!.height, 12);
  assert.equal(children[1]!.width, 50); assert.equal(children[1]!.height, 50);
  assert.equal(children[2]!.width, 120); assert.equal(children[2]!.height, 80);
  assert.equal(children[3]!.width, undefined); assert.equal(children[3]!.height, undefined);
});

test("resize preserves the original, contains proportions and creates editable copies with new ids", () => {
  const doc = fixture();
  const before = JSON.stringify(doc);
  const plan = planResizeDesign(doc, "source", [{ name: "Story", width: 200, height: 400 }]);
  const result = applyOps(doc, plan.ops);
  assert.equal(JSON.stringify(doc), before);
  assert.deepEqual(locate(result.doc, "source")!.node, doc.pages[0]!.children[0]);
  const copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.width, 200);
  assert.equal(copy.height, 400);
  assert.equal(copy.children![0]!.fontSize, 10);
  assert.equal(copy.children![0]!.text, "Una oferta");
  assert.equal(copy.children![0]!.y, 160);
  assert.equal(copy.children![1]!.width, copy.children![1]!.height);
  assert.notEqual(copy.children![0]!.id, "title");
});

test("auto layout keeps fill and flow while dimensions, padding and gap adapt", () => {
  const doc = fixture();
  const root = doc.pages[0]!.children[0]!;
  root.layout = "vertical"; root.gap = 20; root.padding = 20;
  root.children![0]!.width = "fill";
  const plan = planResizeDesign(doc, "source", [{ name: "Small", width: 200, height: 100 }]);
  const result = applyOps(doc, plan.ops);
  const copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.layout, "vertical"); assert.equal(copy.gap, 10); assert.equal(copy.padding, 10);
  assert.equal(copy.children![0]!.width, "fill");
});

test("localization duplicates without translating or modifying the source and remaps internal links", () => {
  const doc = fixture();
  doc.pages[0]!.children[0]!.children![0]!.prototype = [{ trigger: "click", action: "navigate", targetId: "source" }];
  const plan = planLocalization(doc, "source", ["en", "fr"]);
  const result = applyOps(doc, plan.ops);
  assert.equal(plan.copies.length, 2);
  const copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.children![0]!.text, "Una oferta");
  assert.equal(copy.children![0]!.prototype![0]!.targetId, copy.id);
  assert.equal(copy.name, "Oferta · en");
});

test("text fit labels estimates, detects long translated text and does not pretend to measure hug", () => {
  const doc = fixture();
  const root = doc.pages[0]!.children[0]!;
  root.children![0]!.text = "Una descripción traducida que excede ampliamente la caja visible del título";
  const warnings = textFitWarnings(doc, "source");
  assert.equal(warnings[0]!.nodeId, "title");
  assert.equal(warnings[0]!.measurement, "estimated");
  assert.equal(warnings[0]!.status, "possible-overflow");
  root.children![0]!.width = "hug";
  assert.equal(textFitWarnings(doc, "source")[0]!.status, "unmeasured");
});

test("invalid and oversized requests fail before generating operations", () => {
  const doc = fixture();
  assert.throws(() => planResizeDesign(doc, "source", [{ name: "Invalid", width: 0, height: 100 }]), /dimensiones/);
  assert.throws(() => planLocalization(doc, "source", ["en", "en"]), /repetidos/);
  assert.throws(() => planLocalization(doc, "source", ["en; rm"]), /idioma/);
  doc.pages[0]!.children[0]!.children = Array.from({ length: 700 }, (_, i) => ({ id: `n${i}`, type: "rect" as const }));
  assert.throws(() => planLocalization(doc, "source", ["en", "fr", "de"]), /2000/);
});

test("resize fixes the target box even when source has size limits and remaps scaled motion", () => {
  const doc = fixture();
  const source = doc.pages[0]!.children[0]!;
  source.maxWidth = 400;
  source.maxHeight = 200;
  source.motion = { durationMs: 1000, fps: 30, tracks: [{ nodeId: "title", property: "y", keyframes: [
    { timeMs: 0, value: 20, easing: "linear" }, { timeMs: 1000, value: 40, easing: "linear" },
  ] }] };
  const plan = planResizeDesign(doc, "source", [{ name: "Story", width: 200, height: 400 }]);
  const result = applyOps(doc, plan.ops);
  const copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.maxHeight, undefined);
  assert.equal(copy.motion!.tracks[0]!.nodeId, copy.children![0]!.id);
  assert.equal(copy.motion!.tracks[0]!.keyframes[0]!.value, 160);
  assert.equal(source.maxHeight, 200);
});

test("resize uses inherited theme for numeric tokens including tuple padding", () => {
  const doc = fixture();
  doc.variables["size"] = { type: "number", value: 20, axis: "mode", values: { compact: 10 } };
  doc.themes = [{ id: "mode", name: "Mode", modes: [{ id: "normal", name: "Normal" }, { id: "compact", name: "Compact" }] }];
  const source = doc.pages[0]!.children[0]!;
  source.padding = ["$size", "$size"];
  source.children![0]!.fontSize = "$size";
  doc.pages[0]!.children = [{ id: "outer", type: "frame", theme: { mode: "compact" }, children: [source] }];
  const plan = planResizeDesign(doc, "source", [{ name: "Small", width: 200, height: 100 }]);
  const result = applyOps(doc, plan.ops);
  const copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.children![0]!.fontSize, 5);
  assert.deepEqual(copy.padding, [5, 5]);
});
