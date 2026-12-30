import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { applyDocumentDelta, createDocumentDelta } from "../../../../src/core/operations/documentDelta.ts";
import {
  clipsChildren,
  componentDeps,
  createInteractionPins,
  createMountCandidates,
  createValidity,
  cullGeometry,
  depsFor,
  depsValid,
  filterExtent,
  fontFamilies,
  interactionPinIds,
  intersects,
  modelBox,
  modelPaintBounds,
  mountedRoots,
  sameMountedRoots,
  nodesById,
  outlineExtent,
  rootIdOf,
  rootIndex,
  SAFETY,
  shadowExtent,
  usesGeometryVariables,
  viewBox,
  type CacheEntry,
  type CullInput,
  type PaintBounds,
  type WorldBox,
} from "../../../../src/editor/features/canvas/cullModel.ts";

test("las mismas raíces montadas permiten reutilizar el árbol solo si no cambia la pertenencia", () => {
  const visible = new Set(["a", "b"]);
  assert.ok(sameMountedRoots(visible, new Set(["b", "a"])));
  assert.ok(!sameMountedRoots(visible, new Set(["a", "c"])));
  assert.ok(!sameMountedRoots(visible, new Set(["a"])));
  assert.ok(sameMountedRoots(null, null));
  assert.ok(!sameMountedRoots(null, new Set()));
  assert.ok(!sameMountedRoots(new Set(), null));
});

test("viewBox pasa la cámara a unidades del mundo con margen", () => {
  assert.deepEqual(viewBox({ x: 0, y: 0, zoom: 1 }, 1000, 500, 0), { x: 0, y: 0, w: 1000, h: 500 });
  assert.deepEqual(viewBox({ x: -200, y: 100, zoom: 2 }, 1000, 500, 0), { x: 100, y: -50, w: 500, h: 250 });
  assert.deepEqual(viewBox({ x: 0, y: 0, zoom: 1 }, 1000, 500, 0.5), { x: -500, y: -250, w: 2000, h: 1000 });
});

test("shadowExtent: la mayor sombra exterior, ignora inset y comas de rgba", () => {
  assert.equal(shadowExtent(""), 0);
  assert.equal(shadowExtent("none"), 0);
  assert.equal(shadowExtent("0px 30px 60px 10px #00000099"), 100);
  assert.equal(shadowExtent("rgba(0, 0, 0, 0.5) -4px 2px 8px, inset 0px 0px 40px 40px red"), 14);
  assert.equal(shadowExtent("inset 0px 0px 0px 2px #fff"), 0);
  assert.equal(shadowExtent("var(--x)"), Infinity);
});

test("filterExtent: desenfoque a 3σ y drop-shadow; url() desconocido", () => {
  assert.equal(filterExtent("blur(10px)"), 30);
  assert.equal(filterExtent("drop-shadow(rgba(0, 0, 0, 0.4) 4px -6px 2px) blur(1px)"), 4 + 6 + 6 + 3);
  assert.equal(filterExtent("url(#f)"), Infinity);
  assert.equal(outlineExtent("2px", "3px", "dashed"), 5);
  assert.equal(outlineExtent("", "", ""), 0);
  assert.equal(clipsChildren("hidden", "", ""), true);
  assert.equal(clipsChildren("", "hidden", "auto"), true);
  assert.equal(clipsChildren("", "", ""), false);
});

test("modelPaintBounds solo con geometría exacta; lo demás se mide", () => {
  const rect: JavNode = { id: "r", type: "rect", x: 10, y: 20, width: 100, height: 50 };
  assert.deepEqual(modelPaintBounds(rect), { x: 10 - SAFETY, y: 20 - SAFETY, w: 100 + 2 * SAFETY, h: 50 + 2 * SAFETY });
  assert.equal(modelPaintBounds({ ...rect, visible: false }), "empty");
  // Hijos que pueden sobresalir: desconocido. Recortando, exacto.
  const frame: JavNode = { id: "f", type: "frame", x: 0, y: 0, width: 100, height: 100, children: [{ id: "c", type: "rect", x: 500, y: 0, width: 10, height: 10 }] };
  assert.equal(modelPaintBounds(frame), null);
  assert.ok(modelPaintBounds({ ...frame, clip: true }));
  assert.equal(modelPaintBounds({ ...frame, overflow: "scroll-y" }), null, "con scroll se mide y se conserva");
  // Hug, texto, instancias, grupos, vectores y variables: se miden.
  assert.equal(modelPaintBounds({ ...rect, width: "hug" }), null);
  assert.equal(modelPaintBounds({ id: "t", type: "text", text: "x", width: 100, height: 20 }), null);
  assert.equal(modelPaintBounds({ id: "i", type: "instance", ref: "c", width: 100, height: 20 } as JavNode), null);
  assert.equal(modelPaintBounds({ ...rect, minWidth: 200 }), null);
  assert.equal(modelPaintBounds({ ...rect, blur: "$blur" } as unknown as JavNode), null);
  // Sombra, borde y rotación amplían la caja.
  const fx = modelPaintBounds({ ...rect, shadow: { x: 0, y: 30, blur: 60, spread: 10, color: "#000" }, stroke: { color: "#fff", width: 4, align: "outside" } }) as Exclude<PaintBounds, "empty">;
  assert.equal(fx.x, 10 - 100 - SAFETY);
  const rot = modelPaintBounds({ ...rect, rotation: 90 }) as Exclude<PaintBounds, "empty">;
  assert.ok(Math.abs(rot.w - (50 + 2 * SAFETY)) < 1e-6 && Math.abs(rot.h - (100 + 2 * SAFETY)) < 1e-6);
});

test("modelBox: caja exacta del elemento raíz para imanes, sin efectos", () => {
  assert.deepEqual(modelBox({ id: "r", type: "rect", x: 10, y: 20, width: 100, height: 50, shadow: { x: 0, y: 9, blur: 9, color: "#000" } }), { x: 10, y: 20, w: 100, h: 50 });
  assert.equal(modelBox({ id: "f", type: "frame", width: "hug", height: 10 }), null);
  assert.equal(modelBox({ id: "t", type: "text", text: "x", width: 10, height: 10 }), null);
});

test("mountedRoots: monta lo desconocido, lo fijado y lo que corta la vista; histéresis hasta OUTER", () => {
  const roots: JavNode[] = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, type: "frame" }));
  const bounds = new Map<string, PaintBounds>([
    ["a", { x: 0, y: 0, w: 10, h: 10 }],
    ["b", { x: 5000, y: 0, w: 10, h: 10 }],
    ["c", { x: 1500, y: 0, w: 10, h: 10 }],
    ["e", "empty"],
    ["f", { x: 9000, y: 0, w: 10, h: 10 }],
  ]);
  const base = {
    roots, bounds, pinned: new Set(["f"]), keep: new Set<string>(), regions: [],
    inner: { x: 0, y: 0, w: 1000, h: 1000 }, outer: { x: -1000, y: -1000, w: 3000, h: 3000 },
  };
  // d sin caja: se monta. b lejos: no. c entre INNER y OUTER: solo si ya estaba. e vacía: no. f fijada: sí.
  assert.deepEqual([...mountedRoots({ ...base, previous: new Set() })], ["a", "d", "f"]);
  assert.deepEqual([...mountedRoots({ ...base, previous: new Set(["c", "b"]) })], ["a", "c", "d", "f"]);
  assert.deepEqual([...mountedRoots({ ...base, previous: new Set(), regions: [{ x: 4990, y: 0, w: 20, h: 20 }] })], ["a", "b", "d", "f"]);
  assert.deepEqual([...mountedRoots({ ...base, previous: new Set(), keep: new Set(["b"]) })], ["a", "b", "d", "f"]);
});

test("una caja medida caduca si cambia el nodo, un componente usado o (con variables geométricas) las variables", () => {
  const comp: JavNode = { id: "comp", type: "frame", reusable: true, width: 10, height: 10 };
  const inst: JavNode = { id: "root", type: "frame", children: [{ id: "i", type: "instance", ref: "comp" } as JavNode] };
  const plain: JavNode = { id: "plain", type: "frame", fill: "$color", children: [{ id: "t", type: "text", text: "x", color: "$ink" }] };
  const sized: JavNode = { id: "sized", type: "frame", padding: "$space" } as unknown as JavNode;
  const doc = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: [comp, inst, plain, sized] }], meta: {} } as unknown as JavDocument;
  const byId = nodesById(doc);
  assert.deepEqual([...componentDeps(inst, byId).keys()], ["comp"]);
  const d1 = depsFor(doc, inst, byId);
  assert.equal(depsValid(d1, doc, inst, byId), true);
  const comp2 = { ...comp, width: 20 };
  const doc2 = { ...doc, pages: [{ ...doc.pages[0]!, children: [comp2, inst, plain, sized] }] } as JavDocument;
  assert.equal(depsValid(d1, doc2, inst, nodesById(doc2)), false, "cambió el componente");
  assert.equal(depsValid(d1, doc, { ...inst, width: 20 }, byId), false, "cambió la geometría del nodo");
  // Variables solo de color: cambiar variables no invalida; con una variable geométrica, sí.
  assert.equal(usesGeometryVariables(plain), false);
  assert.equal(usesGeometryVariables(sized), true);
  const doc3 = { ...doc, variables: { space: { type: "number", value: 8 } } } as unknown as JavDocument;
  assert.equal(depsValid(depsFor(doc, plain, byId), doc3, plain, byId), true);
  assert.equal(depsValid(depsFor(doc, sized, byId), doc3, sized, byId), false);
});

test("el color de texto conserva la medida hug y publica la caja para el nodo actual", () => {
  const text: JavNode = { id: "t", type: "text", text: "Hola", color: "#111111" };
  const root: JavNode = { id: "root", type: "frame", width: "hug", height: "hug", layout: "vertical", children: [text] };
  const doc: JavDocument = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: [root] }], meta: { createdWith: "Jav Design", createdAt: "2026-11-30T00:00:00.000Z", updatedAt: "2026-11-30T00:00:00.000Z" } };
  const entry: CacheEntry = {
    deps: depsFor(doc, root, nodesById(doc)), bounds: { x: 5000, y: 0, w: 100, h: 50 },
    box: { x: 5000, y: 0, w: 90, h: 40 }, families: new Set(["inter"]), keep: false,
  };
  const next = { ...root, children: [{ ...text, color: "#222222" }] };
  const doc2 = { ...doc, pages: [{ ...doc.pages[0]!, children: [next] }] };
  const byId = nodesById(doc2);
  assert.equal(depsValid(entry.deps, doc2, next, byId), true);
  const geometry = cullGeometry({ roots: [next], doc: doc2, byId, cache: new Map([[root.id, entry]]), settled: true, modelBounds: modelPaintBounds });
  assert.equal(geometry.bounds.get(root.id), entry.bounds);
  assert.equal(geometry.boxes.get(root.id)?.node, next);
  assert.equal(geometry.boxes.get(root.id)?.box, entry.box);
  assert.equal(geometry.keep.size, 0);
  const incremental = applyDocumentDelta(doc, createDocumentDelta(doc, doc2));
  assert.equal(depsValid(entry.deps, incremental, incremental.pages[0]!.children[0]!, nodesById(incremental)), true, "delta real del editor");
  const loading = cullGeometry({ roots: [next], doc: doc2, byId, cache: new Map([[root.id, entry]]), settled: false, modelBounds: modelPaintBounds });
  assert.equal(loading.boxes.size, 0);
  assert.equal(loading.keep.has(root.id), true, "las fuentes pendientes aún impiden desmontar");

  // Una coincidencia previa no permite reutilizar geometría tras otra clase de edición.
  for (const patch of [
    { text: "Texto más largo" }, { fontFamily: "Roboto" }, { fontSize: 32 }, { width: 100 },
    { rotation: 20 }, { visible: false }, { clip: true }, { overflow: "scroll-y" },
    { blur: 12 }, { stroke: { width: 6, color: "#000" } }, { shadow: { x: 10, y: 0, blur: 5, color: "#000" } },
    { fill: "#fff" }, { theme: { scheme: "dark" } }, { overrides: { t: { text: "Otro" } } },
  ] satisfies Partial<JavNode>[]) {
    const changed = { ...next, children: [{ ...next.children[0]!, ...patch }] };
    assert.equal(depsValid(entry.deps, doc2, changed, byId), false, JSON.stringify(patch));
  }
  assert.equal(depsValid(entry.deps, { ...doc2, fonts: {} }, next, byId), false, "cambio de fuentes del documento");
  assert.equal(depsValid(entry.deps, doc2, { ...next, layout: "horizontal" }, byId), false, "layout del ancestro");
  assert.equal(depsValid(entry.deps, doc2, { ...next, children: [] }, byId), false, "estructura del subárbol");
});

test("reutilizar color conserva invalidaciones de recursos, componentes y otros tipos de nodo", () => {
  const text: JavNode = { id: "t", type: "text", color: "#111", fontSize: "$size" };
  const image: JavNode = { id: "img", type: "image", src: "attachment:old" };
  const component: JavNode = { id: "component", type: "text", reusable: true, text: "Componente", color: "#111" };
  const instance: JavNode = { id: "instance", type: "instance", ref: component.id };
  const root: JavNode = { id: "root", type: "frame", children: [text, image, instance] };
  const doc: JavDocument = { format: "jav", version: 2, name: "d", variables: { size: { type: "number", value: 16 } }, pages: [{ id: "p", name: "P", children: [root, component] }], meta: { createdWith: "Jav Design", createdAt: "2026-11-30T00:00:00.000Z", updatedAt: "2026-11-30T00:00:00.000Z" } };
  const deps = depsFor(doc, root, nodesById(doc));
  const next = { ...root, children: [{ ...text, color: "$ink" }, image, instance] };
  const current = { ...doc, pages: [{ ...doc.pages[0]!, children: [next, component] }] };
  const byId = nodesById(current);
  assert.equal(depsValid(deps, current, next, byId), true);
  assert.equal(depsValid(deps, { ...current, variables: { size: { type: "number", value: 20 } } }, next, byId), false);
  assert.equal(depsValid(deps, { ...current, themes: [] }, next, byId), false);
  const changedComponent = { ...current, pages: [{ ...current.pages[0]!, children: [next, { ...component, color: "#222" }] }] };
  assert.equal(depsValid(deps, changedComponent, next, nodesById(changedComponent)), false, "componentes siguen siendo estrictos incluso con color");
  for (const changed of [
    { ...image, src: "attachment:new" },
    { ...image, color: "#222" },
    { ...instance, overrides: { t: { color: "#222" } } },
    { ...instance, children: [{ id: "slot-content", type: "text", slotOf: "slot", text: "Nuevo" }] } as JavNode,
  ]) {
    const edited = { ...next, children: next.children.map((node) => node.id === changed.id ? changed : node) };
    assert.equal(depsValid(deps, current, edited, byId), false, changed.id);
  }
});

test("rootIndex y rootIdOf: ids internos de instancia y de slot caen en su raíz", () => {
  const roots: JavNode[] = [{ id: "a", type: "frame", children: [{ id: "inst", type: "instance", ref: "x" } as JavNode] }, { id: "b", type: "rect" }];
  const idx = rootIndex(roots);
  assert.equal(rootIdOf(idx, "inst"), "a");
  assert.equal(rootIdOf(idx, "inst/child/deep"), "a");
  assert.equal(rootIdOf(idx, "b"), "b");
  assert.equal(rootIdOf(idx, "nope"), undefined);
});

test("fontFamilies normaliza pilas de estilo en línea", () => {
  assert.deepEqual(fontFamilies(`"Inter", "Noto Sans", sans-serif`), ["inter", "noto sans", "sans-serif"]);
});

test("intersects es estricto en los bordes", () => {
  assert.equal(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 }), false);
  assert.equal(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 9.9, y: 0, w: 5, h: 5 }), true);
});

test("cullGeometry: una raíz hug solo se desmonta con medida vigente y fuentes asentadas", () => {
  const hug: JavNode = { id: "hug", type: "frame", x: 5000, y: 0, width: "hug", height: "hug", layout: "vertical", children: [{ id: "t", type: "text", text: "x" }] } as JavNode;
  const text: JavNode = { id: "txt", type: "text", x: 9000, y: 0, text: "hola" };
  const exact: JavNode = { id: "exact", type: "rect", x: 7000, y: 0, width: 10, height: 10 };
  const roots = [hug, text, exact];
  const doc = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: roots }], meta: {} } as unknown as JavDocument;
  const byId = nodesById(doc);
  const view = { inner: { x: 0, y: 0, w: 1000, h: 1000 }, outer: { x: -1000, y: -1000, w: 3000, h: 3000 }, regions: [], pinned: new Set<string>(), previous: new Set<string>() };
  const entry = (n: JavNode, over: Partial<CacheEntry> = {}): CacheEntry => ({
    deps: depsFor(doc, n, byId), bounds: { x: Number(n.x), y: 0, w: 120, h: 40 }, box: { x: Number(n.x), y: 0, w: 100, h: 30 }, families: new Set(), keep: false, ...over,
  });
  const base = { roots, doc, byId, settled: true, modelBounds: modelPaintBounds };
  const mount = (g: ReturnType<typeof cullGeometry>) => [...mountedRoots({ roots, bounds: g.bounds, keep: g.keep, ...view })];

  // Sin medida: se conservan montadas (comportamiento previo); la exacta se desmonta con la caja del modelo.
  const none = cullGeometry({ ...base, cache: new Map() });
  assert.deepEqual([...none.keep], ["hug", "txt"]);
  assert.deepEqual(mount(none), ["hug", "txt"]);
  assert.equal(none.boxes.size, 0);

  // Medidas vigentes: fuera de la vista se desmontan y publican su caja de layout, atada al nodo medido.
  const cache = new Map([["hug", entry(hug)], ["txt", entry(text)]]);
  const ok = cullGeometry({ ...base, cache });
  assert.deepEqual([...ok.keep], []);
  assert.deepEqual(mount(ok), []);
  assert.deepEqual(ok.boxes.get("hug"), { node: hug, box: { x: 5000, y: 0, w: 100, h: 30 } });
  assert.equal(ok.boxes.has("exact"), false, "la caja exacta sale del modelo, no se publica");

  // Fuentes cargando: se conoce la medida, pero no se desmonta ni se publica.
  const loading = cullGeometry({ ...base, cache, settled: false });
  assert.deepEqual(mount(loading), ["hug", "txt"]);
  assert.equal(loading.boxes.size, 0);

  // El nodo cambió (contenido, tamaño…): la medida caduca y vuelve a montarse hasta medirla de nuevo.
  const hug2 = { ...hug, children: [{ id: "t", type: "text", text: "más texto" }] } as JavNode;
  const roots2 = [hug2, text, exact];
  const doc2 = { ...doc, pages: [{ ...doc.pages[0]!, children: roots2 }] } as JavDocument;
  const changed = cullGeometry({ ...base, roots: roots2, doc: doc2, byId: nodesById(doc2), cache });
  assert.deepEqual([...changed.keep], ["hug"]);
  assert.equal(changed.boxes.has("hug"), false);

  // Scroll en el DOM y vista previa responsive: nunca se desmontan.
  const scroll = cullGeometry({ ...base, cache: new Map([["hug", entry(hug, { keep: true })], ["txt", entry(text)]]) });
  assert.deepEqual(mount(scroll), ["hug"]);
  const preview = cullGeometry({ ...base, cache, live: new Set(["txt"]) });
  assert.deepEqual(mount(preview), ["txt"]);
  assert.equal(preview.boxes.has("txt"), false);
});

/** Cuenta las lecturas de `Map` durante `fn`: el coste de buscar, sin depender del reloj. */
function mapGets(fn: () => void): number {
  const original = Map.prototype.get;
  let calls = 0;
  Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) {
    calls++;
    return original.call(this, key);
  };
  try {
    fn();
  } finally {
    Map.prototype.get = original;
  }
  return calls;
}

/** Documento con `cards` raíces; cada una con una instancia cuyos overrides traen texto (cadenas que no son ids). */
function cardsDoc(cards: number): { doc: JavDocument; roots: JavNode[] } {
  const comp: JavNode = { id: "comp", type: "frame", reusable: true, width: 10, height: 10, children: [{ id: "label", type: "text", text: "x" }] };
  const roots = Array.from({ length: cards }, (_, i): JavNode => ({
    id: `card-${i}`, type: "frame", width: "hug", height: "hug", layout: "vertical",
    children: [{ id: `inst-${i}`, type: "instance", ref: "comp", overrides: { label: { text: `Etiqueta ${i}` } } } as JavNode],
  }));
  const doc = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: roots }, { id: "kit", name: "Kit", children: [comp] }], meta: {} } as unknown as JavDocument;
  return { doc, roots };
}

test("F1: buscar y validar una raíz no escala con el número de raíces", () => {
  const cost = (cards: number) => {
    const { doc, roots } = cardsDoc(cards);
    const byId = nodesById(doc);
    const deps = depsFor(doc, roots[0]!, byId);
    assert.deepEqual([...deps.components.keys()], ["comp"], "solo ids reales como componentes");
    assert.deepEqual(deps.missing, ["Etiqueta 0"], "el texto queda aparte");
    return {
      miss: mapGets(() => byId.get("no-existe")),
      valid: mapGets(() => assert.equal(depsValid(deps, doc, roots[0]!, byId), true)),
    };
  };
  assert.deepEqual(cost(2000), cost(10));
});

test("el primer paneo consulta solo la franja precalculada y respeta la histéresis de cada paso", () => {
  const { roots } = cardsDoc(5000);
  const bounds = new Map(roots.map(({ id }, i) => [id, { x: i % 20 * 260, y: Math.floor(i / 20) * 220, w: 240, h: 200 }]));
  const candidates = createMountCandidates();
  const query = (step: CullInput) => mountedRoots({ ...step, roots: candidates(step) });
  const pinned = new Set<string>(), keep = new Set<string>();
  let previous = new Set<string>();
  const input = (y: number): CullInput => ({
    roots, bounds, pinned, keep, previous, regions: [],
    inner: viewBox({ x: 64, y, zoom: 1 }, 778, 832, 0.5),
    outer: viewBox({ x: 64, y, zoom: 1 }, 778, 832, 1),
  });
  const distant = viewBox({ x: 0, y: 0, zoom: 0.05 }, 778, 832, 1);
  assert.ok(candidates({ ...input(64), inner: distant, outer: distant }).length > 1000);
  previous = query(input(64));
  assert.ok(candidates(input(64)).length < 200, "al acercarse se descarta la franja de la vista general");
  for (let i = 1; i <= 60; i++) {
    const step = input(64 - i * 7);
    const reads = mapGets(() => { previous = query(step); });
    assert.ok(reads < 200, `paso ${i}: ${reads} lecturas para 5.000 raíces`);
    assert.deepEqual([...previous], [...mountedRoots(step)]);
  }
});

test("la preselección respeta saltos de cámara, zoom, capturas, fijaciones y cambios de documento y medida", () => {
  const { roots } = cardsDoc(512);
  const bounds = new Map<string, PaintBounds>(roots.map(({ id }, i) => [id, { x: i * 200, y: i % 3 * 20, w: 50, h: 60 }]));
  bounds.delete("card-500");
  bounds.set("card-499", "empty");
  const candidates = createMountCandidates();
  let state: CullInput = { roots, bounds, pinned: new Set(), keep: new Set(), previous: new Set(), regions: [],
    inner: { x: 0, y: 0, w: 400, h: 200 }, outer: { x: -100, y: -50, w: 600, h: 300 } };
  const check = (patch: Partial<CullInput>) => {
    state = { ...state, ...patch };
    const next = mountedRoots({ ...state, roots: candidates(state) });
    assert.deepEqual([...next], [...mountedRoots(state)]);
    state.previous = next;
  };
  check({});
  check({ keep: new Set(["card-498"]) });
  check({ pinned: new Set(["card-499", "card-497"]) });
  check({ bounds: new Map(bounds).set("card-496", state.inner) });
  check({ roots: [...roots].reverse() });
  check({ regions: [{ x: 99000, y: 0, w: 40, h: 300 }] });
  check({ regions: [], pinned: new Set(), keep: new Set() });
  for (const x of [-200, -199, -50000, 750, 0]) {
    for (const zoom of [1, 0.05, 3]) {
      check({ inner: viewBox({ x, y: 0, zoom }, 800, 600, 0.5), outer: viewBox({ x, y: 0, zoom }, 800, 600, 1) });
    }
  }
});

test("F1: el índice plano conserva «gana el último» y los ids que aparecen invalidan", () => {
  const first: JavNode = { id: "dup", type: "rect", width: 1, height: 1 };
  const last: JavNode = { id: "dup", type: "rect", width: 2, height: 2 };
  const doc = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: [first] }, { id: "q", name: "Q", children: [{ id: "f", type: "frame", children: [last] } as JavNode] }], meta: {} } as unknown as JavDocument;
  assert.equal(nodesById(doc).get("dup"), last);
  assert.equal(nodesById(doc), nodesById(doc), "un índice por snapshot");

  // Instancia hacia un componente borrado: al reaparecer (deshacer), la medida caduca como antes.
  const inst: JavNode = { id: "root", type: "frame", children: [{ id: "i", type: "instance", ref: "gone" } as JavNode] };
  const without = { format: "jav", version: 2, name: "d", variables: {}, pages: [{ id: "p", name: "P", children: [inst] }], meta: {} } as unknown as JavDocument;
  const deps = depsFor(without, inst, nodesById(without));
  assert.deepEqual(deps.missing, ["gone"]);
  const back = { ...without, pages: [{ id: "p", name: "P", children: [inst, { id: "gone", type: "frame", reusable: true } as JavNode] }] } as JavDocument;
  assert.equal(depsValid(deps, without, inst, nodesById(without)), true);
  assert.equal(depsValid(deps, back, inst, nodesById(back)), false);
});

test("F1: las raíces sin medida vigente se calculan una vez por documento y versión de la caché", () => {
  const { doc, roots } = cardsDoc(50);
  const byId = nodesById(doc);
  const cache = new Map<string, CacheEntry>(roots.slice(0, 40).map((r) => [r.id, { deps: depsFor(doc, r, byId), bounds: { x: 0, y: 0, w: 1, h: 1 }, box: null, families: new Set(), keep: false }]));
  const invalid = createValidity();
  const first = invalid(doc, roots, byId, cache, 0);
  assert.deepEqual([...first], roots.slice(40).map((r) => r.id));
  assert.equal(mapGets(() => assert.equal(invalid(doc, roots, byId, cache, 0), first)), 0, "mismo frame lógico: sin trabajo");
  cache.delete("card-0");
  assert.equal(invalid(doc, roots, byId, cache, 1).has("card-0"), true, "la versión nueva recalcula");
  const edited = { ...roots[1]!, width: 50 } as JavNode;
  const roots2 = [roots[0]!, edited, ...roots.slice(2)];
  const doc2 = { ...doc, pages: [{ ...doc.pages[0]!, children: roots2 }, doc.pages[1]!] } as JavDocument;
  assert.equal(invalid(doc2, roots2, nodesById(doc2), cache, 1).has("card-1"), true, "un commit recalcula");
});

test("F6: la selección y el hover solo fijan raíces que no se montarían solas", () => {
  const roots: JavNode[] = ["a", "b", "c", "d", "e"].map((id, i) => ({ id, type: "frame", x: i * 1000, y: 0, width: 100, height: 100, children: [{ id: `${id}-hijo`, type: "rect", width: 10, height: 10 }] }) as JavNode);
  const rootOf = rootIndex(roots);
  const bounds = new Map<string, PaintBounds>([["a", { x: 0, y: 0, w: 100, h: 100 }], ["b", { x: 1000, y: 0, w: 100, h: 100 }], ["c", "empty"], ["e", { x: 4000, y: 0, w: 100, h: 100 }]]);
  const keep = new Set(["e"]);
  const inner: WorldBox = { x: -50, y: -50, w: 600, h: 600 };
  const pins = createInteractionPins();
  // «a» se ve: fijarla no cambia nada, el lienzo no tiene por qué volver a renderizar.
  assert.equal(pins(["a-hijo"], "a", rootOf, bounds, keep, inner), "");
  // «b» fuera de la vista y «c» vacía sí dependen de la fijación; «d» (caja desconocida) y «e» (keep) se montan igual.
  const key = pins(["b-hijo", "a", "d", "e"], "c", rootOf, bounds, keep, inner);
  assert.deepEqual(interactionPinIds(key), ["b", "c"]);
  assert.equal(pins(["d", "e", "b-hijo", "a"], "c", rootOf, bounds, keep, inner), key, "mismo conjunto, misma clave");
  assert.deepEqual(interactionPinIds(""), []);

  // Equivalencia con la regla de siempre: fijar todo lo seleccionado o solo lo que dice la clave monta lo mismo.
  for (const selection of [["a"], ["b"], ["a", "b-hijo"], ["c"], ["d"], ["e"], []]) {
    for (const hover of [null, "a", "b", "c-hijo"]) {
      for (const previous of [new Set<string>(), new Set(["b"])]) {
        const all = new Set([...selection, ...(hover ? [hover] : [])].map((id) => rootIdOf(rootOf, id)!));
        const some = new Set(interactionPinIds(createInteractionPins()(selection, hover, rootOf, bounds, keep, inner)));
        const input = { roots, bounds, keep, inner, outer: { x: -500, y: -500, w: 1700, h: 1500 }, regions: [], previous };
        assert.deepEqual([...mountedRoots({ ...input, pinned: some })], [...mountedRoots({ ...input, pinned: all })], `${selection}/${hover}`);
      }
    }
  }
});

test("F6: la clave de fijación se memoiza: llamarla en cada cambio del store no busca raíces", () => {
  const { roots } = cardsDoc(200);
  let gets = 0;
  const index = rootIndex(roots);
  const rootOf = { get: (id: string) => { gets++; return index.get(id); } };
  const bounds = new Map<string, PaintBounds>(roots.map((r) => [r.id, { x: 0, y: 0, w: 1, h: 1 }]));
  const keep = new Set<string>();
  const inner: WorldBox = { x: 0, y: 0, w: 10, h: 10 };
  const selection = [roots[3]!.id];
  const pins = createInteractionPins();
  pins(selection, null, rootOf, bounds, keep, inner);
  const after = gets;
  for (let i = 0; i < 50; i++) pins(selection, null, rootOf, bounds, keep, inner);
  assert.equal(gets, after, "mismas entradas: sin trabajo");
  const moved = { ...inner, x: 500 };
  assert.deepEqual(interactionPinIds(pins(selection, null, rootOf, bounds, keep, moved)), selection);
  assert.equal(gets, after, "la cámara cambia la visibilidad sin volver a resolver el id");
  assert.equal(pins(selection, null, rootOf, bounds, keep, inner), "");
  pins([...selection], null, rootOf, bounds, keep, inner);
  assert.ok(gets > after, "una selección nueva se vuelve a calcular");
});

test("en vista general solo la selección exige el detalle completo de una raíz visible", () => {
  const roots: JavNode[] = [{id:"f",type:"frame",children:[{id:"t",type:"text"}]}];
  const rootOf = rootIndex(roots), inner = {x:0,y:0,w:100,h:100};
  const bounds = new Map([["f",inner]]);
  const pins = createInteractionPins(true);
  assert.equal(pins([], "t", rootOf,bounds,new Set(),inner),"");
  assert.equal(pins([], "f", rootOf,bounds,new Set(),inner),"");
  assert.deepEqual(interactionPinIds(pins(["t"], "t", rootOf,bounds,new Set(),inner)),["f"]);
  assert.deepEqual(interactionPinIds(pins(["f"], null, rootOf,bounds,new Set(),inner)),["f"]);
  assert.deepEqual(interactionPinIds(pins([], "t", rootOf,bounds,new Set(),{...inner,x:1000})),["f"]);
});
