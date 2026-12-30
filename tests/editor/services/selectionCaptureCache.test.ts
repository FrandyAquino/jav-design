import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test, type TestContext } from "node:test";
import { SelectionCaptureCache } from "../../../src/editor/services/selectionCaptureCache.ts";
import { selectionCaptureTask } from "../../../src/editor/services/selectionCaptureTask.ts";

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const previous = Object.getOwnPropertyDescriptor(globalThis, "MutationObserver");
  const pending: object[] = [];
  let notify!: (records: object[]) => void;
  let active = 0;
  class Observer {
    constructor(callback: typeof notify) { notify = callback; active++; }
    observe() {}
    disconnect() { active--; }
    takeRecords() { return pending.splice(0); }
  }
  Object.defineProperty(globalThis, "MutationObserver", { value: Observer, configurable: true });
  const view = { devicePixelRatio: 1, getComputedStyle: () => ({ color: "black" }) };
  const face = { family: "Inter", status: "loaded" };
  const fonts = Object.assign(new EventTarget(), { status: "loaded", faces: [face], *[Symbol.iterator]() { yield* this.faces; } });
  const doc = { defaultView: view, fonts, adoptedStyleSheets: [], styleSheets: [] as object[], head: {} };
  const world = Object.assign(new EventTarget(), {
    ownerDocument: doc, isConnected: true, getAnimations: () => [] as object[], querySelector: () => null as object | null,
  });
  const visual = { snapshot: {}, world: world as unknown as HTMLElement, key: "documento/página/a,b/región/1/fondo" };
  const shot = { blob: new Blob(["texto de prueba"], { type: "image/png" }), width: 200, height: 100 };
  const cache = new SelectionCaptureCache();
  t.after(() => {
    cache.clear();
    if (previous) Object.defineProperty(globalThis, "MutationObserver", previous);
    else Reflect.deleteProperty(globalThis, "MutationObserver");
    assert.equal(active, 0);
    assert.equal(getEventListeners(world, "scroll").length, 0);
    for (const type of ["loading", "loadingdone", "loadingerror"]) assert.equal(getEventListeners(fonts, type).length, 0);
  });
  return { cache, visual, shot, doc, world, view, active: () => active, mutate() { pending.push({ type: "childList" }); },
    containment() {
      const record = { type: "attributes", target: world, attributeName: "data-jav-containment" };
      notify([record]);
      pending.push(record);
    } };
}

test("seis envíos sintéticos a dos escalas reutilizan solo el PNG de la misma revisión y tamaño", async t => {
  const { cache, visual, shot, containment } = fixture(t);
  let captures = 0, uploads = 0;
  for (const scale of [1, 2]) {
    const current = { ...visual, key: visual.key + scale };
    for (let i = 0; i < 3; i++) {
      const attachment = await selectionCaptureTask(async () => {
        const hit = cache.read(current);
        if (hit) return hit;
        captures++;
        const result = { ...shot, width: 200 * scale, height: 100 * scale };
        cache.begin(current)?.(result, []);
        return result;
      }, async result => {
        uploads++;
        assert.equal(result.blob, shot.blob);
        assert.equal(result.width, 200 * scale);
        return { id: String(uploads), type: "png", name: "prueba", source: "selection", bytes: result.blob.size, width: result.width, height: result.height };
      }, 4000);
      assert.equal(attachment?.id, String(uploads));
      containment();
    }
  }
  assert.equal(captures, 2);
  assert.equal(uploads, 6);
});

test("la revisión, clave, mundo, escala, CSSOM y fuentes invalidan aunque el DOM no avise", t => {
  const { cache, visual, shot, doc, view, world, active } = fixture(t);
  const seed = () => { cache.begin(visual)?.(shot, []); assert.equal(cache.read(visual)?.blob, shot.blob); };
  for (const change of [{ snapshot: {} }, { key: "otro" }, { world: {} as HTMLElement }]) {
    seed();
    assert.equal(cache.read({ ...visual, ...change }), undefined);
  }
  for (const change of [
    () => { view.devicePixelRatio = 2; }, () => { doc.fonts.faces[0] = { ...doc.fonts.faces[0]! }; },
    () => doc.fonts.dispatchEvent(new Event("loading")), () => world.dispatchEvent(new Event("scroll")),
    () => t.mock.timers.tick(10_000), () => { doc.styleSheets.push({ media: { length: 0 }, cssRules: [], href: "local" }); },
  ]) {
    seed();
    change();
    assert.equal(cache.read(visual), undefined);
    assert.equal(active(), 0);
  }
});

test("un resultado tardío, descartado, vacío, demasiado grande o con mutaciones pendientes no envenena la caché", t => {
  const { cache, visual, shot, mutate, active } = fixture(t);
  const old = cache.begin(visual);
  cache.begin(visual)?.(shot, []);
  old?.();
  assert.equal(cache.read(visual)?.blob, shot.blob);
  for (const invalid of [undefined, new Blob([], { type: "image/png" }), new Blob(["x"], { type: "image/jpeg" }),
    new Blob([new Uint8Array(5 * 1024 * 1024 + 1)], { type: "image/png" })]) {
    cache.begin(visual)?.(invalid && { ...shot, blob: invalid }, []);
    assert.equal(cache.read(visual), undefined);
    assert.equal(active(), 0);
  }
  const finish = cache.begin(visual);
  mutate();
  finish?.(shot, []);
  assert.equal(cache.read(visual), undefined);
});

test("los avisos ya resueltos de la misma carga no invalidan el PNG, un ciclo nuevo sí", t => {
  const { cache, visual, shot, doc, active } = fixture(t);
  const fonts = Object.assign(doc.fonts, { ready: Promise.resolve(doc.fonts) });
  const seed = () => {
    const finish = cache.begin(visual);
    fonts.dispatchEvent(new Event("loading"));
    fonts.dispatchEvent(new Event("loadingdone"));
    finish?.(shot, []);
    assert.equal(cache.read(visual)?.blob, shot.blob);
  };
  for (const change of [
    () => { fonts.ready = Promise.resolve(fonts); },
    () => { fonts.status = "loading"; fonts.dispatchEvent(new Event("loading")); fonts.status = "loaded"; },
    () => { fonts.dispatchEvent(new Event("loadingerror")); },
    () => { fonts.faces[0]!.family = "Arial"; },
    () => { fonts.faces[0] = { ...fonts.faces[0]! }; },
  ]) {
    seed();
    change();
    assert.equal(cache.read(visual), undefined);
    assert.equal(active(), 0);
  }
  const finish = cache.begin(visual);
  fonts.ready = Promise.resolve(fonts);
  finish?.(shot, []);
  assert.equal(cache.read(visual), undefined);
});

test("recursos volátiles, fuentes pendientes y hojas opacas permiten capturar sin guardar", t => {
  const { cache, visual, doc, world, active, shot: fixtureShot } = fixture(t);
  world.querySelector = () => ({});
  assert.equal(cache.begin(visual), undefined);
  world.querySelector = () => null;
  doc.fonts.status = "loading";
  assert.equal(cache.begin(visual), undefined);
  doc.fonts.status = "loaded";
  doc.styleSheets.push({ media: { length: 0 }, get cssRules() { throw new Error("opaca"); } });
  const finish = cache.begin(visual);
  finish?.(fixtureShot, []);
  assert.equal(cache.read(visual), undefined);
  assert.equal(active(), 0);
});
