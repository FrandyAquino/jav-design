/** node --import tsx docs/audit/benchmarks/wave7-geometry.mjs <base> <candidato>
 * Solo Node. El DOM aporta cajas sintéticas, sin motor de layout, efectos de React ni pintura.
 * Una muestra es el recorrido de una raíz invalidada o un lazo de 24 movimientos.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installGeometryProbe } from "../../../scripts/benchmark/geometryReads.ts";
import { pagesFixture } from "../../../scripts/benchmark/pagesFixture.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";

async function load(dir) {
  // El hook y su renderer deben compartir React incluso si cada árbol tiene dependencias propias.
  const local = createRequire(resolve(dir, "package.json"));
  const from = file => import(pathToFileURL(resolve(dir, "src", file + ".ts")).href);
  const canvas = file => from("editor/features/canvas/" + file);
  return {
    createElement: local("react").createElement, renderToStaticMarkup: local("react-dom/server").renderToStaticMarkup,
    ...(await from("editor/state/store")), ...(await from("core/operations/ops")),
    ...(await canvas("cullMeasure")), ...(await canvas("cullModel")),
    ...(await canvas("canvasPointerMove")), ...(await canvas("useCanvasView")),
  };
}
const versions = { base: await load(process.argv[2]), candidate: await load(process.argv[3]) };
class Box {
  constructor(node = {}) {
    this.node = node;
    this.style = { getPropertyValue: () => "" };
    this.height = typeof node.height === "number" ? node.height : 20;
    for (const child of node.children ?? []) {
      const box = new Box(child);
      box.previousElementSibling = this.lastElementChild;
      this.lastElementChild = box;
    }
  }
  closest() { return this === viewport ? null : world; }
  getBoundingClientRect() {
    const { x: left = 0, y: top = 0, width: w } = this.node;
    const width = typeof w === "number" ? w : 80;
    return { left, top, width, height: this.height, right: left + width, bottom: top + this.height };
  }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  hasAttribute() { return false; }
  getAttribute(key) { return key === "data-jav-type" ? this.node.type : null; }
}
const world = new Box(), viewport = new Box();
world.isConnected = true;
const timeline = { currentTime: 0 };
Object.assign(globalThis, {
  window: new globalThis.EventTarget(), document: { timeline, fonts: new globalThis.EventTarget(), querySelector: () => world },
  CSS: { escape: id => id }, Element: Box, HTMLElement: Box, SVGElement: class {},
  MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
});

const pages = validateDocument(pagesFixture().doc);
const multiple = blankDocument("Selección múltiple");
multiple.pages[0].children = Array.from({ length: 400 }, (_, i) => ({
  id: "frame-" + i, type: "frame", width: 160, height: 100, x: i % 26 * 190, y: Math.floor(i / 26) * 130,
}));
const selection = validateDocument(multiple);
const boxes = new Map(selection.pages[0].children.map(node => ['[data-jav-id="' + node.id + '"]', new Box(node)]));
world.querySelector = selector => boxes.get(selector);

function prepare(api, kind) {
  if (kind === "commit-text") {
    let doc = pages;
    const root = new Box(doc.pages[0].children[0]);
    const id = root.node.children[0].children[0].id;
    let deps = api.depsFor(doc, root.node, api.nodesById(doc));
    return i => {
      const text = i % 2 ? "Corto" : "Texto sintético mucho más largo para cambiar el número de líneas.";
      doc = api.applyOps(doc, [{ op: "update", id, props: { text } }]).doc;
      const next = doc.pages[0].children[0], byId = api.nodesById(doc);
      assert.equal(api.depsValid(deps, doc, next, byId), false);
      deps = api.depsFor(doc, next, byId);
      root.height = i % 2 ? 9000 : 9040;
      timeline.currentTime++;
      return () => {
        const m = api.measureRoot(root, { left: 0, top: 0 }, 1);
        assert.equal(m.box.h, root.height);
      };
    };
  }
  const viewportRef = { current: viewport };
  let view;
  api.renderToStaticMarkup(api.createElement(function Controller() {
    view = api.useCanvasView(viewportRef, selection.pages[0].children);
    return null;
  }));
  const ctl = { ...view, viewportRef, setBoxRect() {}, drag: { current: {
    kind: "marquee", start: { x: -5, y: -30 }, base: [], prev: [], scope: null,
  } } };
  return () => {
    api.useEditor.setState({ doc: selection, pageId: selection.pages[0].id, camera: { x: 0, y: 0, zoom: 1 }, selection: [] });
    return () => {
      for (let i = 1; i <= 24; i++) {
        timeline.currentTime++;
        api.canvasPointerMove(ctl, { clientX: -5 + 4920 * i / 24, clientY: -30 + 2085 * i / 24 });
      }
      assert.equal(api.useEditor.getState().selection.length, 400);
    };
  };
}
function stats(samples) {
  const sorted = samples.toSorted((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(samples.length * p) - 1];
  return { n: samples.length, p50: quantile(.5), p95: quantile(.95), worst: sorted.at(-1), samples };
}
const results = {};
for (const kind of ["commit-text", "marquee"]) {
  const cases = Object.entries(versions).map(([label, api]) => ({ label, setup: prepare(api, kind), ms: [], cpu: [] }));
  for (let i = -1; i < 20; i++) {
    for (const c of i % 2 ? cases.toReversed() : cases) {
      const run = c.setup(i);
      const cpu = process.cpuUsage(), start = performance.now();
      run();
      const ms = performance.now() - start, used = process.cpuUsage(cpu);
      if (i >= 0) { c.ms.push(ms); c.cpu.push((used.user + used.system) / 1000); }
    }
  }
  results[kind] = {};
  for (const c of cases) {
    const stop = installGeometryProbe();
    const iterations = kind === "commit-text" ? 20 : 1;
    for (let i = 0; i < iterations; i++) c.setup(i)();
    const geometry = stop();
    assert.ok(geometry.reads && geometry.attributed >= geometry.reads * .9);
    results[kind][c.label] = { ms: stats(c.ms), processCpuMs: stats(c.cpu), iterations, geometry };
  }
}
console.log(JSON.stringify({ node: process.version, syntheticDOM: true, results }, null, 2));
