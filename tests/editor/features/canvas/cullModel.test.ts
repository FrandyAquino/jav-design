import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import {
  clipsChildren,
  componentDeps,
  cullGeometry,
  depsFor,
  depsValid,
  filterExtent,
  fontFamilies,
  intersects,
  modelBox,
  modelPaintBounds,
  mountedRoots,
  nodesById,
  outlineExtent,
  rootIdOf,
  rootIndex,
  SAFETY,
  shadowExtent,
  usesGeometryVariables,
  viewBox,
  type CacheEntry,
  type PaintBounds,
} from "../../../../src/editor/features/canvas/cullModel.ts";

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
  assert.equal(depsValid(d1, doc, { ...inst }, byId), false, "cambió el nodo");
  // Variables solo de color: cambiar variables no invalida; con una variable geométrica, sí.
  assert.equal(usesGeometryVariables(plain), false);
  assert.equal(usesGeometryVariables(sized), true);
  const doc3 = { ...doc, variables: { space: { type: "number", value: 8 } } } as unknown as JavDocument;
  assert.equal(depsValid(depsFor(doc, plain, byId), doc3, plain, byId), true);
  assert.equal(depsValid(depsFor(doc, sized, byId), doc3, sized, byId), false);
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
