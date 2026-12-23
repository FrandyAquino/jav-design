/** Control funcional del envío en una copia desechable. No genera píxeles ni mide rendimiento de raster. */
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { useEditor } from "./src/editor/state/store.ts";
import { captureForSend } from "./src/editor/services/attachments.ts";
import { sendDiagnostics } from "./src/editor/services/sendDiagnostics.ts";
import { subscribeMount, mountRequest } from "./src/editor/lib/canvasMount.ts";
import { blankDocument } from "./src/core/library/starter.ts";
import { applyOps } from "./src/core/operations/ops.ts";

const { Blob, Event, EventTarget, Response } = globalThis;
const version = process.argv[2];
assert.ok(["base", "candidate"].includes(version));
const counts = { raster: 0, encoded: 0, uploaded: 0, reused: 0 };
const observers = new Set();
class Observer {
  constructor(callback) { this.callback = callback; }
  observe() { observers.add(this); }
  disconnect() { observers.delete(this); }
  takeRecords() { return []; }
}
class Element extends EventTarget {
  constructor(id, left = 0) { super(); this.id = id; this.left = left; }
  isConnected = true;
  offsetWidth = 100;
  offsetHeight = 200;
  style = {};
  children = [];
  classList = { remove() {} };
  getClientRects() { return [this.getBoundingClientRect()]; }
  getBoundingClientRect() { return { left: this.left, top: 0, width: this.offsetWidth, height: this.offsetHeight }; }
  getAnimations() { return []; }
  querySelectorAll() { return []; }
  querySelector(selector) { return this.children.find(el => selector === '[data-jav-id="' + el.id + '"]') ?? null; }
  matches() { return false; }
  appendChild(el) { this.children.push(el); }
  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
  remove() {}
  cloneNode() { return new Element(this.id, this.left); }
}
const world = new Element("world");
const selection = ["a", "b", "c", "d", "e"];
world.children = selection.map((id, i) => new Element(id, 120 * i));
const { doc } = applyOps(blankDocument("Prueba"), selection.map((id, i) => ({ op: "insert", node: {
  type: "frame", id, x: i * 120, y: 0, width: 100, height: 200,
} })));
const view = { devicePixelRatio: 1, getComputedStyle: () => ({ color: "black", fontFamily: "", transform: "none", getPropertyValue: () => "#eee" }) };
const fonts = Object.assign(new EventTarget(), { status: "loaded", ready: Promise.resolve(), *[Symbol.iterator]() {} });
world.ownerDocument = { defaultView: view, head: {}, body: new Element(), documentElement: {}, fonts, adoptedStyleSheets: [],
  styleSheets: [], querySelector: () => world, createElement: () => new Element() };
let expected;
Object.assign(globalThis, {
  MutationObserver: Observer, HTMLElement: Element, document: world.ownerDocument, window: view,
  getComputedStyle: view.getComputedStyle, CSS: { escape: s => s },
  fetch: async (url, request) => {
    assert.match(url, /^\/api\/attachments\?/);
    assert.equal(await request.body.text(), expected);
    return Response.json({ ok: true, attachment: { id: String(++counts.uploaded), source: "selection" } });
  },
  mockRaster: async (node, options) => {
    counts.raster++;
    options.stylesRead?.([]);
    assert.deepEqual(node.children[0].children.map(el => el.id), selection);
    assert.equal(options.pixelRatio, view.devicePixelRatio);
    const payload = expected;
    return {
      width: options.width * options.pixelRatio, height: options.height * options.pixelRatio,
      toBlob(callback, type) { counts.encoded++; callback(new Blob([payload], { type })); },
    };
  },
});
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./selectionRaster.ts" && context.parentURL?.endsWith("/services/screenshot.ts")) {
      const source = 'export * from "' + next(name, context).url + '"; export const selectionRasterCanvas = globalThis.mockRaster;';
      return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
    }
    return next(name, context);
  },
});
const unsubscribe = subscribeMount(() => {
  for (const observer of observers) observer.callback([{ type: "attributes", target: world, attributeName: "data-jav-containment" }]);
});
try {
  for (let i = 0; i < 30; i++) {
    view.devicePixelRatio = i % 2 + 1;
    expected = "revisión " + i + " a escala " + view.devicePixelRatio;
    useEditor.setState({ doc: { ...doc }, docId: "doc", pageId: doc.pages[0].id, selection, connected: true });
    for (const pass of ["cold", "repeat"]) {
      const ref = i + "-" + pass;
      sendDiagnostics.begin(ref);
      const result = await captureForSend("new", 4000, ref);
      assert.equal(result?.id, String(i * 2 + (pass === "cold" ? 1 : 2)));
      assert.equal(mountRequest().regions.length, 0);
      const capture = sendDiagnostics.snapshot().at(-1).capture;
      if (version === "candidate") {
        assert.equal(capture.reused, pass === "repeat");
        assert.equal(capture.fallback, false);
        if (capture.reused) counts.reused++;
      }
    }
  }
  const n = version === "candidate" ? 30 : 60;
  assert.deepEqual(counts, { raster: n, encoded: n, uploaded: 60, reused: 60 - n });
  console.log(JSON.stringify({ version, pairs: 30, roots: 5, scales: [1, 2], mock: ["DOM", "raster", "toBlob", "fetch"], counts }));
} finally {
  fonts.dispatchEvent(new Event("loading"));
  unsubscribe();
  hooks.deregister();
}
