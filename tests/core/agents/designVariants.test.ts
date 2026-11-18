import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { planResizeDesign, planLocalization, textFitWarnings } from "../../../src/core/agents/designVariants.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { resolveResponsiveTree } from "../../../src/core/model/responsive.ts";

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

test("integrated copies clear a demoted root connection and readiness, preserving annotations and nested components", () => {
  const doc = fixture(), root = doc.pages[0]!.children[0]!;
  root.reusable = true; root.codeConnect = { module: "@/Card", export: "Card" };
  root.devReady = true; root.devAnnotation = "Mantener esta especificación";
  root.children!.push({ id: "nested", type: "frame", reusable: true, width: 100, height: 80, devReady: true, devAnnotation: "Nota interna", codeConnect: { module: "@/Nested", export: "Nested" } });
  validateDocument(doc);
  const before = structuredClone(doc);
  for (const plan of [planLocalization(doc, "source", ["en"]), planResizeDesign(doc, "source", [{ name: "Post", width: 1080, height: 1080 }])]) {
    const result = applyOps(doc, plan.ops), copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
    assert.equal(copy.reusable, undefined); assert.equal(copy.codeConnect, undefined);
    assert.notEqual(copy.devReady, true); assert.equal(copy.devAnnotation, root.devAnnotation);
    const nested = copy.children!.find(n => n.codeConnect?.export === "Nested")!;
    assert.equal(nested.reusable, true); assert.notEqual(nested.devReady, true); assert.equal(nested.devAnnotation, "Nota interna");
    validateDocument(result.doc);
  }
  assert.deepEqual(doc, before);
});

test("integrated copies preserve valid Code Connect on variant sets", () => {
  const doc = fixture(), root = doc.pages[0]!.children[0]!;
  root.variantSet = { axes: [{ id: "state", name: "Estado", values: ["on", "off"] }] };
  root.codeConnect = { module: "@/Toggle", export: "Toggle" };
  root.children = ["on", "off"].map(state => ({ id: state, type: "frame", reusable: true, width: 100, height: 50, variant: { state } }));
  validateDocument(doc);
  for (const plan of [planLocalization(doc, "source", ["en"]), planResizeDesign(doc, "source", [{ name: "Post", width: 1080, height: 1080 }])]) {
    const result = applyOps(doc, plan.ops), copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
    assert.deepEqual(copy.codeConnect, root.codeConnect); assert.ok(copy.variantSet);
    assert.ok(copy.children!.every(n => n.reusable)); validateDocument(result.doc);
  }
});

test("fixed formats remove own responsive patches including instance overrides without touching external components", () => {
  const doc = fixture(), root = doc.pages[0]!.children[0]!;
  root.responsive = { enabled: true }; root.breakpoints = { mobile: { width: 300 } };
  root.children![0]!.breakpoints = { mobile: { fontSize: 6, visible: false } };
  const component = { id: "external", type: "frame" as const, reusable: true, width: 100, height: 80,
    codeConnect: { module: "@/External", export: "External" }, breakpoints: { mobile: { padding: 30 } },
    children: [{ id: "external-label", name: "label", type: "text" as const, text: "Original", fontSize: 16, breakpoints: { mobile: { fontSize: 8 } } }] };
  doc.pages[0]!.children.push(component);
  root.children!.push({ id: "instance", type: "instance", ref: "external", width: 100, height: 80, breakpoints: { mobile: { width: 50 } }, overrides: { label: { text: "Personalizado", breakpoints: { mobile: { fontSize: 2 } } } } });
  validateDocument(doc);
  const before = structuredClone(doc);
  const plan = planResizeDesign(doc, "source", [{ name: "Phone", width: 390, height: 600 }]);
  const result = applyOps(doc, plan.ops), copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
  assert.equal(copy.responsive, undefined); assert.equal(copy.breakpoints, undefined);
  assert.ok(copy.children!.every(n => n.breakpoints === undefined));
  const instance = copy.children!.find(n => n.type === "instance")!;
  assert.deepEqual(instance.overrides, { label: { text: "Personalizado" } }); assert.equal(instance.ref, "external");
  assert.deepEqual(locate(result.doc, "external")!.node, component);
  assert.equal(resolveResponsiveTree(result.doc, copy, 390).children![0]!.fontSize, copy.children![0]!.fontSize);
  assert.match(plan.warnings.join(" "), /fijo|estático/); assert.match(plan.warnings.join(" "), /responsive|breakpoints/);
  assert.deepEqual(doc, before); validateDocument(result.doc);
});

test("code copies become static from saved results and React localization rejects raster honestly", () => {
  for (const kind of ["generator", "react"] as const) {
    const doc = fixture(), root = doc.pages[0]!.children[0]!;
    root.code = { kind, source: kind === "generator" ? "return []" : "export default function Card() { return null; }" };
    root.devReady = true; root.devAnnotation = "Nota del resultado";
    if (kind === "react") root.children = [{ id: "raster", type: "image", width: 400, height: 200, src: "data:image/png;base64,AA==" }];
    const before = structuredClone(doc);
    const plan = planResizeDesign(doc, "source", [{ name: "Post", width: 1080, height: 1080 }]);
    const result = applyOps(doc, plan.ops), copy = locate(result.doc, result.bindings[plan.copies[0]!.alias]!)!.node;
    assert.equal(copy.code, undefined); assert.notEqual(copy.devReady, true); assert.equal(copy.devAnnotation, root.devAnnotation);
    assert.match(plan.warnings.join(" "), /guardado/); assert.match(plan.warnings.join(" "), /estátic/);
    if (kind === "react") {
      assert.equal(copy.children![0]!.type, "image"); assert.equal(copy.children![0]!.src, root.children![0]!.src);
      assert.throws(() => planLocalization(doc, "source", ["en"]), /React.*raster|raster.*React/);
    } else {
      const local = planLocalization(doc, "source", ["en"]), localized = applyOps(doc, local.ops);
      const translated = locate(localized.doc, localized.bindings[local.copies[0]!.alias]!)!.node;
      assert.equal(translated.code, undefined); assert.equal(translated.children![0]!.text, "Una oferta");
      const edited = applyOps(localized.doc, [{ op: "update", id: translated.children![0]!.id, props: { text: "An offer" } }]);
      assert.equal(locate(edited.doc, translated.children![0]!.id)!.node.text, "An offer");
      assert.equal(locate(edited.doc, "title")!.node.text, "Una oferta");
    }
    assert.deepEqual(doc, before);
    root.children = [];
    assert.throws(() => planResizeDesign(doc, "source", [{ name: "Post", width: 1080, height: 1080 }]), /guardado/);
    if (kind === "generator") assert.throws(() => planLocalization(doc, "source", ["en"]), /guardado/);
  }
});

test("text fit warns that base estimates do not certify responsive profiles", () => {
  const doc = fixture();
  doc.pages[0]!.children[0]!.responsive = { enabled: true };
  doc.pages[0]!.children[0]!.children![0]!.breakpoints = { mobile: { width: 10, fontSize: 40 } };
  const warnings = textFitWarnings(doc, "title");
  assert.ok(warnings.some(w => w.status === "unmeasured" && /base/.test(w.message) && /breakpoints|móvil/.test(w.message)));
});

test("localization keeps responsive profiles while fixed copies discard breakpoint-only overrides", () => {
  const doc = fixture(), root = doc.pages[0]!.children[0]!;
  root.responsive = { enabled: true };
  root.children![0]!.breakpoints = { mobile: { fontSize: 12 } };
  const local = planLocalization(doc, "source", ["en"]), localized = applyOps(doc, local.ops);
  const copy = locate(localized.doc, localized.bindings[local.copies[0]!.alias]!)!.node;
  assert.deepEqual(copy.responsive, root.responsive);
  assert.deepEqual(copy.children![0]!.breakpoints, root.children![0]!.breakpoints);
  doc.pages[0]!.children.push({ id: "external", type: "frame", reusable: true, children: [{ id: "label", type: "text", text: "Label" }] });
  root.children!.push({ id: "one", type: "instance", ref: "external", overrides: { label: { breakpoints: { mobile: { fontSize: 12 } } } } });
  const plan = planResizeDesign(doc, "source", [{ name: "Post", width: 1080, height: 1080 }]), resized = applyOps(doc, plan.ops);
  assert.equal(locate(resized.doc, resized.bindings[plan.copies[0]!.alias]!)!.node.children!.find(n => n.type === "instance")!.overrides, undefined);
  assert.ok(root.children!.find(n => n.id === "one")!.overrides);
});

test("integrated static code copies preserve remapping and one-step undo/redo", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { DocStore } = await import("../../../src/server/storage/documents.ts");
  const dir = await mkdtemp(join(tmpdir(), "jav-static-copies-")), store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Copies", "blank"), source = structuredClone(await store.get(id));
    source.pages = fixture().pages;
    const root = source.pages[0]!.children[0]!;
    root.code = { kind: "generator", source: "throw new Error('must stay inert')" };
    root.devReady = true; root.devAnnotation = "Conservar"; root.responsive = { enabled: true };
    root.children![0]!.prototype = [{ trigger: "click", action: "navigate", targetId: root.id }];
    root.motion = { durationMs: 1000, fps: 30, tracks: [{ nodeId: "title", property: "y", keyframes: [{ timeMs: 0, value: 20, easing: "linear" }] }] };
    await store.commit(id, source, { agent: "Tú", summary: "Seed", nodeIds: [root.id] });
    const before = structuredClone(await store.get(id));
    for (const plan of [planLocalization(before, root.id, ["en"]), planResizeDesign(before, root.id, [{ name: "Post", width: 1080, height: 1080 }])]) {
      const result = applyOps(await store.get(id), plan.ops), count = store.activity.length;
      await store.commit(id, result.doc, { agent: "QA", summary: "Copy", nodeIds: result.changed });
      assert.equal(store.activity.length, count + 1);
      const copy = locate(await store.get(id), result.bindings[plan.copies[0]!.alias]!)!.node;
      assert.equal(copy.code, undefined);
      assert.equal(copy.children![0]!.prototype![0]!.targetId, copy.id);
      assert.equal(copy.motion!.tracks[0]!.nodeId, copy.children![0]!.id);
      assert.equal(store.undo(id, "Tú"), true);
      assert.deepEqual((await store.get(id)).pages, before.pages);
      assert.equal(store.redo(id, "Tú"), true);
      assert.equal(locate(await store.get(id), copy.id)!.node.code, undefined);
      assert.equal(store.undo(id, "Tú"), true);
    }
  } finally { await store.flush(); await rm(dir, { recursive: true, force: true }); }
});
