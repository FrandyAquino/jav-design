import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import type { GroupItem, Mat2 } from "../../../../src/core/model/transform.ts";
import { locate, walk } from "../../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../../src/core/operations/ops.ts";
import {
  clampFactor,
  groupBoxAt,
  groupPatchesFor,
  groupResizePatches,
  scaleAnchorLocal,
  scaleAt,
  scaleCommit,
  scaleFactor,
  scalePreview,
  transformableIds,
  unionRect,
  type ScaleDrag,
} from "../../../../src/editor/features/canvas/groupDrag.ts";
import { snapResize, snapTargetsFrom } from "../../../../src/editor/features/canvas/snap.ts";
import { resizePatch, snapEdgesFor, type ConstraintCtx, type Mods, type ResizeDrag, type SnapFn } from "../../../../src/editor/features/canvas/transformDrag.ts";

const I: Mat2 = [1, 0, 0, 1];
const R90: Mat2 = [0, 1, -1, 0];
const none: Mods = { shift: false, alt: false, noSnap: false };

test("redimensionado múltiple conserva fracciones cuando el ajuste a píxeles está desactivado", () => {
  const round = (n: number) => Math.round(n * 100) / 100;
  const start = { x: 0, y: 0, w: 100, h: 100 };
  const drag = { box: start, handle: "e" as const, start: { x: 100, y: 50 } };
  const end = groupBoxAt(drag, { x: 100.5, y: 50 }, none, undefined, round).box;
  assert.equal(end.w, 100.5);
  const patches = groupPatchesFor([{ id: "a", item: { box: start, center: { x: 50, y: 50 }, A: I, toParent: I, absolute: true } }], start, end, round);
  assert.equal(patches.a?.width, 100.5);
});

function docWith(...nodes: unknown[]): JavDocument {
  return applyOps(
    starterDocument(),
    nodes.map((node) => ({ op: "insert", node }) as Op),
  ).doc;
}

/** Imán contra un rectángulo objetivo, umbral 6 (como `Canvas` con zoom 1). */
const snapTo = (...rects: { x: number; y: number; w: number; h: number }[]): SnapFn => {
  const targets = snapTargetsFrom(rects);
  return (box, edges) => snapResize(box, edges, targets, 6);
};

test("transformableIds: sin bloqueadas (también por un ancestro), internos ni descendientes de otra elegida", () => {
  const doc = docWith(
    { id: "a", type: "rect", x: 0, y: 0, width: 10, height: 10 },
    { id: "lk", type: "frame", x: 0, y: 0, width: 50, height: 50, locked: true, children: [{ id: "lk-in", type: "rect", x: 0, y: 0, width: 5, height: 5 }] },
    { id: "box", type: "frame", x: 0, y: 0, width: 50, height: 50, children: [{ id: "in", type: "rect", x: 0, y: 0, width: 5, height: 5 }] },
  );
  assert.deepEqual(transformableIds(doc, ["a", "a", "lk", "lk-in", "x/y", "nope", "in", "box"]), ["a", "box"]);
});

test("transformableIds conserva orden y paridad del recorrido con ancestros, slots y varias páginas", () => {
  let doc = docWith(
    { id: "outer", type: "frame", width: 100, height: 100, children: [{ id: "inner", type: "frame", width: 50, height: 50, children: [{ id: "leaf", type: "rect", width: 10, height: 10 }] }] },
    { id: "locked", type: "frame", locked: true, children: [{ id: "locked-leaf", type: "rect", width: 10, height: 10 }] },
    { id: "component", type: "frame", reusable: true, children: [{ id: "slot", type: "frame", layout: "vertical", slot: {} }] },
    { id: "instance", type: "instance", ref: "component" },
  );
  doc = applyOps(doc, [
    { op: "insert", parent: "instance/slot", node: { id: "content", type: "rect", width: 10, height: 10 } },
    { op: "addPage", name: "Otra", as: "other-page" },
    { op: "insert", page: "@other-page", node: { id: "other", type: "rect", width: 10, height: 10 } },
  ]).doc;
  const reference = (ids: readonly string[]) => {
    const found = new Set<string>();
    for (const id of ids) {
      if (id.includes("/") || !locate(doc, id)) continue;
      let at = locate(doc, id);
      let locked = false;
      while (at) {
        locked ||= at.node.locked === true;
        at = at.parent ? locate(doc, at.parent.id) : null;
      }
      if (!locked) found.add(id);
    }
    const inside = new Set<string>();
    for (const id of found) walk(locate(doc, id)!.node.children ?? [], node => { inside.add(node.id); });
    return [...found].filter(id => !inside.has(id));
  };
  const cases = [
    ["leaf", "inner", "outer", "other", "leaf"],
    ["other", "content", "instance/slot", "locked-leaf", "missing", "other"],
    ["content", "other", "instance", "component", "instance/slot"],
    ["locked", "locked-leaf", "inner", "leaf", "content"],
  ];
  assert.deepEqual(transformableIds(doc, cases[0]!), ["outer", "other"]);
  assert.deepEqual(transformableIds(doc, cases[1]!), ["other", "content"]);
  assert.deepEqual(transformableIds(doc, cases[2]!), ["other", "instance", "component"]);
  const pool = ["leaf", "outer", "inner", "locked", "locked-leaf", "content", "instance", "instance/slot", "other", "missing"];
  for (let i = 0; i < 40; i++) cases.push(Array.from({ length: 12 }, (_, j) => pool[(i * 7 + j * (i % 9 + 1)) % pool.length]!));
  for (const ids of cases) assert.deepEqual(transformableIds(doc, ids), reference(ids), ids.join(","));
});

test("unionRect", () => {
  assert.equal(unionRect([]), null);
  assert.deepEqual(unionRect([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: -5, w: 5, h: 5 }]), { x: 0, y: -5, w: 25, h: 15 });
});

test("caja común → patches: una capa sin girar y otra con el padre girado 90°", () => {
  const plain: GroupItem = { box: { x: 0, y: 0, w: 100, h: 50 }, center: { x: 50, y: 25 }, A: I, toParent: I, absolute: true };
  // Padre girado 90° (y la capa con él): mundo → padre = R(−90°); sus ejes locales están intercambiados.
  const turned: GroupItem = { box: { x: 10, y: 10, w: 40, h: 20 }, center: { x: 150, y: 25 }, A: R90, toParent: [0, -1, 1, 0], absolute: true };
  const from = { x: 0, y: 0, w: 200, h: 50 };
  const to = { x: 0, y: 0, w: 400, h: 50 };
  const patches = groupPatchesFor(
    [
      { id: "a", item: plain },
      { id: "b", item: turned },
    ],
    from,
    to,
  );
  // Sin girar: ×2 en x, alto igual (sin `height`).
  assert.deepEqual(patches.a, { width: 200, x: 0 });
  // Girada 90°: el factor de x del mundo va a su alto local; el centro (150 → 300) se lleva al padre: Δ(150, 0) → (0, −150).
  assert.deepEqual(patches.b, { height: 40, y: -150 });
  // Sin cambio: nada.
  assert.deepEqual(groupPatchesFor([{ id: "a", item: plain }], from, from), {});
});

test("groupBoxAt: esquina, lado, Mayús, Alt e imán sobre la caja común", () => {
  const d = { box: { x: 0, y: 0, w: 200, h: 100 }, handle: "se" as const, start: { x: 200, y: 100 } };
  assert.deepEqual(groupBoxAt(d, { x: 240, y: 120 }, none).box, { x: 0, y: 0, w: 240, h: 120 });
  assert.deepEqual(groupBoxAt({ ...d, handle: "e", start: { x: 200, y: 50 } }, { x: 230, y: 90 }, none).box, { x: 0, y: 0, w: 230, h: 100 });
  // Mayús en esquina: manda el eje de mayor cambio relativo (+50/200 vs +10/100 → x).
  assert.deepEqual(groupBoxAt(d, { x: 250, y: 110 }, { ...none, shift: true }).box, { x: 0, y: 0, w: 250, h: 125 });
  // Alt: desde el centro.
  assert.deepEqual(groupBoxAt({ ...d, handle: "e", start: { x: 200, y: 50 } }, { x: 220, y: 50 }, { ...none, alt: true }).box, { x: -20, y: 0, w: 240, h: 100 });
  // Imán: el borde derecho a 3 px de un objetivo en x = 303 se pega.
  const r = groupBoxAt({ ...d, handle: "e", start: { x: 200, y: 50 } }, { x: 300, y: 50 }, none, snapTo({ x: 303, y: 0, w: 10, h: 10 }));
  assert.equal(r.box.w, 303);
  assert.equal(r.guides.length, 1);
  // ⌘: sin imán.
  assert.equal(groupBoxAt({ ...d, handle: "e", start: { x: 200, y: 50 } }, { x: 300, y: 50 }, { ...none, noSnap: true }, snapTo({ x: 303, y: 0, w: 10, h: 10 })).box.w, 300);
});

test("snapEdgesFor: bordes del tirador; con Mayús en esquina solo el eje que manda", () => {
  const box = { x: 0, y: 0, w: 200, h: 100 };
  assert.deepEqual(snapEdgesFor(box, "nw", { x: -5, y: -5 }, false, false), { x: "min", y: "min" });
  assert.deepEqual(snapEdgesFor(box, "e", { x: 5, y: 0 }, true, false), { x: "max" });
  assert.deepEqual(snapEdgesFor(box, "se", { x: 10, y: 20 }, true, false), { y: "max" });
  assert.deepEqual(snapEdgesFor(box, "se", { x: 50, y: 10 }, true, false), { x: "max" });
});

test("resizePatch: forma antigua igual a la spec 013; con modificadores solo los ejes tocados e imán solo sin giro", () => {
  const d: ResizeDrag = {
    kind: "resize",
    handle: "se",
    start: { x: 200, y: 100 },
    id: "a",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    absolute: true,
    t: {},
    toParent: I,
    world0: { x: 0, y: 0, w: 200, h: 100 },
    aligned: true,
    limits: {},
    constraints: null,
  };
  assert.deepEqual(resizePatch(d, { x: 240, y: 120 }, none), { patch: { width: 240, height: 120 }, guides: [], children: {} });
  const e = { ...d, handle: "e" as const, start: { x: 200, y: 50 } };
  assert.deepEqual(resizePatch(e, { x: 230, y: 70 }, none).patch, { width: 230 });
  // Alt: desde el centro; en auto layout se ignora.
  assert.deepEqual(resizePatch(e, { x: 220, y: 50 }, { ...none, alt: true }).patch, { width: 240, x: -20 });
  assert.deepEqual(resizePatch({ ...e, absolute: false }, { x: 220, y: 50 }, { ...none, alt: true }).patch, { width: 220 });
  // Imán.
  const snap = snapTo({ x: 303, y: 0, w: 10, h: 10 });
  const s = resizePatch(e, { x: 300, y: 50 }, none, snap);
  assert.deepEqual(s.patch, { width: 303 });
  assert.equal(s.guides.length, 1);
  // Girada (cadena no alineada): sin imán.
  assert.deepEqual(resizePatch({ ...e, aligned: false }, { x: 300, y: 50 }, none, snap), { patch: { width: 300 }, guides: [], children: {} });
});

test("scaleFactor: esquina (manda el mayor cambio relativo), lado y Alt", () => {
  const box = { x: 0, y: 0, w: 200, h: 100 };
  assert.equal(scaleFactor(box, "se", { x: 100, y: 10 }, false), 1.5);
  assert.equal(scaleFactor(box, "se", { x: 10, y: 100 }, false), 2);
  assert.equal(scaleFactor(box, "e", { x: 50, y: 999 }, false), 1.25);
  assert.equal(scaleFactor(box, "n", { x: 0, y: -50 }, false), 1.5);
  assert.equal(scaleFactor(box, "w", { x: 50, y: 0 }, false), 0.75);
  assert.equal(scaleFactor(box, "e", { x: 50, y: 0 }, true), 1.5);
  // Límites y redondeo.
  assert.equal(scaleFactor(box, "e", { x: -1000, y: 0 }, false), 0.01);
  assert.equal(clampFactor(1e6), 100);
  assert.equal(clampFactor(1.23456), 1.2346);
  assert.equal(clampFactor(Number.NaN), 1);
});

test("scaleAnchorLocal y scaleAt: ancla opuesta (lado: otro eje centrado), Alt al centro, giro e imán", () => {
  const box = { x: 0, y: 0, w: 200, h: 100 };
  assert.deepEqual(scaleAnchorLocal(box, "se", false), { x: 0, y: 0 });
  assert.deepEqual(scaleAnchorLocal(box, "e", false), { x: 0, y: 50 });
  assert.deepEqual(scaleAnchorLocal(box, "nw", true), { x: 100, y: 50 });
  const d = { box, m: I, handle: "se" as const, start: { x: 200, y: 100 } };
  assert.deepEqual(scaleAt(d, { x: 300, y: 110 }, none), { factor: 1.5, anchor: { x: 0, y: 0 }, guides: [] });
  // Una capa girada 90°: el delta del mundo se lleva a sus ejes y el ancla se gira alrededor del centro (100, 50).
  const turned = { box, m: R90, handle: "e" as const, start: { x: 100, y: 150 } };
  const t = scaleAt(turned, { x: 100, y: 250 }, none);
  assert.equal(t.factor, 1.5);
  // Ancla local (0, 50) → desplazamiento (−100, 0) girado 90° → (0, −100).
  assert.deepEqual(t.anchor, { x: 100, y: -50 });
  // Imán: borde derecho a 300 + 3 → factor sale del borde imantado; girada no se imanta.
  const s = scaleAt({ ...d, handle: "e", start: { x: 200, y: 50 } }, { x: 300, y: 50 }, none, snapTo({ x: 303, y: 0, w: 1, h: 1 }));
  assert.equal(s.factor, 1.515);
  assert.equal(s.guides.length, 1);
  assert.equal(scaleAt(turned, { x: 100, y: 250 }, none, snapTo({ x: 303, y: 0, w: 1, h: 1 })).guides.length, 0);
});

test("scalePreview y scaleCommit con valores precalculados: patches de todo el subárbol y un solo replace", () => {
  const doc = docWith({
    id: "card",
    type: "frame",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    radius: 12,
    children: [{ id: "t", type: "text", x: 10, y: 10, text: "Hola", fontSize: 16 }],
  });
  const d: ScaleDrag = {
    kind: "scale",
    handle: "se",
    start: { x: 200, y: 100 },
    doc,
    ids: ["card"],
    box: { x: 0, y: 0, w: 200, h: 100 },
    m: I,
    bounds: { card: { x: 0, y: 0, w: 200, h: 100, inner: { x: 0, y: 0, w: 200, h: 100 } } },
    toParent: { card: I },
    factor: 1,
    anchor: { x: 0, y: 0 },
    last: null,
  };
  assert.deepEqual(scaleCommit(d), { ops: [], detached: 0 });
  const p = scalePreview(d, { x: 400, y: 200 }, none);
  assert.equal(p.factor, 2);
  assert.deepEqual(p.patches, { card: { width: 400, height: 200, radius: 24 }, t: { x: 20, y: 20, fontSize: 32 } });
  // Mismo factor y ancla: misma vista previa (caché).
  assert.equal(scalePreview(d, { x: 400, y: 200 }, none).patches, p.patches);
  const r = scaleCommit(d);
  assert.equal(r.ops.length, 1);
  assert.equal(r.ops[0]!.op, "replace");
  const after = applyOps(doc, r.ops).doc;
  assert.equal(locate(after, "t")!.node.fontSize, 32);
  assert.equal(locate(after, "card")!.node.width, 400);
});

test("groupBoxAt: un eje que no se mueve conserva la caja común sin redondear", () => {
  const box = { x: 0, y: 0, w: 300.4, h: 228.03 };
  const r = groupBoxAt({ box, handle: "se", start: { x: 300.4, y: 228.03 } }, { x: 600.8, y: 228.03 }, { shift: false, alt: false, noSnap: true });
  assert.equal(r.box.h, 228.03);
  assert.equal(r.box.y, 0);
  assert.notEqual(r.box.w, 300.4);
});

test("scaleCommit sobre el documento actual: conserva un cambio concurrente y salta ids borrados", () => {
  const doc = docWith({ id: "card", type: "frame", x: 0, y: 0, width: 200, height: 100, children: [{ id: "t", type: "text", x: 10, y: 10, text: "Hola", fontSize: 16 }] });
  const d: ScaleDrag = {
    kind: "scale",
    handle: "se",
    start: { x: 200, y: 100 },
    doc,
    ids: ["card"],
    box: { x: 0, y: 0, w: 200, h: 100 },
    m: I,
    bounds: { card: { x: 0, y: 0, w: 200, h: 100, inner: { x: 0, y: 0, w: 200, h: 100 } } },
    toParent: { card: I },
    factor: 1,
    anchor: { x: 0, y: 0 },
    last: null,
  };
  scalePreview(d, { x: 400, y: 200 }, none);
  // Mientras se arrastra, otro cambia el texto: el replace final no debe deshacerlo.
  const now = applyOps(doc, [{ op: "update", id: "t", props: { text: "Adiós" } }]).doc;
  const after = applyOps(now, scaleCommit(d, now).ops).doc;
  assert.equal(locate(after, "t")!.node.text, "Adiós");
  assert.equal(locate(after, "t")!.node.fontSize, 32);
  // La capa ya no existe: sin ops y sin excepción.
  const gone = applyOps(doc, [{ op: "delete", id: "card" }]).doc;
  assert.deepEqual(scaleCommit(d, gone).ops, []);
});

// ---------- Constraints y límites (spec 015 · D7) ----------

/** Frame libre 400×300 con un hijo `right`, uno `stretch` y uno `scale`; contexto inyectado (sin DOM). */
function constrainedFrame(): { doc: JavDocument; ctx: ConstraintCtx } {
  const doc = docWith({
    id: "f",
    type: "frame",
    x: 0,
    y: 0,
    width: 400,
    height: 300,
    children: [
      { id: "r", type: "rect", x: 300, y: 10, width: 80, height: 40, constraintX: "right" },
      { id: "s", type: "rect", x: 20, y: 100, width: 360, height: 40, constraintX: "stretch", constraintY: "bottom" },
      { id: "k", type: "rect", x: 100, y: 200, width: 40, height: 20, constraintX: "scale" },
    ],
  });
  return { doc, ctx: { doc, from: { w: 400, h: 300 }, sizes: {} } };
}

const frameDrag = (ctx: ConstraintCtx | null, limits = {}): ResizeDrag => ({
  kind: "resize",
  handle: "se",
  start: { x: 400, y: 300 },
  id: "f",
  x: 0,
  y: 0,
  w: 400,
  h: 300,
  absolute: true,
  t: {},
  toParent: I,
  world0: { x: 0, y: 0, w: 400, h: 300 },
  aligned: true,
  limits,
  constraints: ctx,
});

test("resizePatch: un frame con hijos libres añade sus patches de constraints", () => {
  const { ctx } = constrainedFrame();
  const r = resizePatch(frameDrag(ctx), { x: 500, y: 360 }, none);
  assert.deepEqual(r.patch, { width: 500, height: 360 });
  assert.deepEqual(r.children, {
    r: { x: 400 },
    s: { y: 160, width: 460 },
    k: { x: 125, width: 50 },
  });
  // Solo el eje tocado: con «e» el alto no cambia (los `bottom` no se mueven).
  const e = resizePatch({ ...frameDrag(ctx), handle: "e", start: { x: 400, y: 150 } }, { x: 500, y: 150 }, none);
  assert.deepEqual(e.children, { r: { x: 400 }, s: { width: 460 }, k: { x: 125, width: 50 } });
  // Sin contexto (no es frame o no tiene hijos libres): nada.
  assert.deepEqual(resizePatch(frameDrag(null), { x: 500, y: 360 }, none).children, {});
});

test("resizePatch: mín./máx. frenan el tirador sin mover el borde opuesto; los hijos siguen el tamaño recortado", () => {
  const { ctx } = constrainedFrame();
  const r = resizePatch(frameDrag(ctx, { maxW: 450, minH: 280 }), { x: 600, y: 200 }, none);
  assert.deepEqual(r.patch, { width: 450, height: 280 });
  assert.deepEqual(r.children.r, { x: 350 });
  // Tirador «w»: el ancla (borde derecho, x = 400) se queda en su sitio.
  const nw = resizePatch({ ...frameDrag(null, { minW: 380 }), handle: "w", start: { x: 0, y: 150 } }, { x: 100, y: 150 }, none);
  assert.deepEqual(nw.patch, { width: 380, x: 20 });
});

test("groupPatchesFor: una capa frame añade los patches de sus hijos; límites con el centro fijo", () => {
  const { ctx } = constrainedFrame();
  const item: GroupItem = { box: { x: 0, y: 0, w: 400, h: 300 }, center: { x: 200, y: 150 }, A: I, toParent: I, absolute: true };
  const from = { x: 0, y: 0, w: 400, h: 300 };
  const to = { x: 0, y: 0, w: 500, h: 300 };
  const patches = groupPatchesFor([{ id: "f", item, limits: {}, constraints: ctx }], from, to);
  assert.deepEqual(patches, { f: { width: 500, x: 0 }, r: { x: 400 }, s: { width: 460 }, k: { x: 125, width: 50 } });
  // maxW 450: el centro de la capa (250) se mantiene → x = 25; los hijos siguen 400 → 450.
  const lim = groupPatchesFor([{ id: "f", item, limits: { maxW: 450 }, constraints: ctx }], from, to);
  assert.deepEqual(lim.f, { width: 450, x: 25 });
  assert.deepEqual(lim.r, { x: 350 });
});

// ---------- Grupos (spec 016 · D6) ----------

/** Grupo libre en (50, 40) con dos rects y un texto hug; la caja medida es 200 × 100. */
function groupDoc(): { doc: JavDocument; ctx: ConstraintCtx } {
  const doc = docWith({
    id: "g",
    type: "group",
    x: 50,
    y: 40,
    children: [
      { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 50, constraintX: "right" },
      { id: "b", type: "rect", x: 100, y: 50, width: 100, height: 50 },
      { id: "t", type: "text", x: 20, y: 60, text: "Hola" },
    ],
  });
  return { doc, ctx: { doc, from: { w: 200, h: 100 }, sizes: { t: { w: 40, h: 20 } }, group: true } };
}

test("groupDoc: el grupo existe con sus hijos tal cual (sin normalizar nada)", () => {
  const { doc } = groupDoc();
  const g = locate(doc, "g")!.node;
  assert.equal(g.type, "group");
  assert.equal(g.width, undefined);
  assert.deepEqual(g.children?.map((c) => [c.id, c.x, c.y]), [["a", 0, 0], ["b", 100, 50], ["t", 20, 60]]);
});

test("resizePatch: redimensionar un grupo escala su contenido y el grupo no recibe width/height", () => {
  const { ctx } = groupDoc();
  const d: ResizeDrag = { ...frameDrag(ctx), id: "g", x: 50, y: 40, w: 200, h: 100, start: { x: 250, y: 140 }, world0: { x: 50, y: 40, w: 200, h: 100 } };
  // «se» +200, +100 → ×2 en ambos ejes: sin x/y (el ancla nw no se mueve) ni tamaño en el grupo.
  const r = resizePatch(d, { x: 450, y: 240 }, none);
  assert.deepEqual(r.patch, {});
  assert.deepEqual(r.children, {
    // `scale/scale` aunque `a` diga constraintX «right».
    a: { width: 200, height: 100 },
    b: { x: 200, y: 100, width: 200, height: 100 },
    // Texto hug: solo se recoloca.
    t: { x: 40, y: 120 },
  });
  // «nw»: el ancla es la esquina se; el grupo se mueve (x/y) y sigue sin tamaño.
  const nw = resizePatch({ ...d, handle: "nw", start: { x: 50, y: 40 } }, { x: -50, y: -10 }, none);
  assert.deepEqual(nw.patch, { x: -50, y: -10 });
  assert.equal(nw.children.b?.width, 150);
});

test("groupPatchesFor: un grupo en la selección escala sus hijos y su patch lleva solo x/y", () => {
  const { ctx } = groupDoc();
  const g: GroupItem = { box: { x: 50, y: 40, w: 200, h: 100 }, center: { x: 150, y: 90 }, A: I, toParent: I, absolute: true };
  const plain: GroupItem = { box: { x: 300, y: 40, w: 100, h: 100 }, center: { x: 350, y: 90 }, A: I, toParent: I, absolute: true };
  // Caja común 50…400 × 40…140 → ancho ×2 desde el borde izquierdo.
  const patches = groupPatchesFor(
    [
      { id: "g", item: g, limits: {}, constraints: ctx },
      { id: "r", item: plain, limits: {} },
    ],
    { x: 50, y: 40, w: 350, h: 100 },
    { x: 50, y: 40, w: 700, h: 100 },
  );
  // Como cualquier capa, `groupResizeRect` escribe la x del eje tocado; nunca el ancho.
  assert.deepEqual(patches.g, { x: 50 });
  assert.deepEqual(patches.a, { width: 200 });
  assert.deepEqual(patches.b, { x: 200, width: 200 });
  assert.deepEqual(patches.t, { x: 40 });
  assert.deepEqual(patches.r, { width: 200, x: 550 });
  // El lote resultante es válido: un grupo no admite width/height.
  const ops: Op[] = Object.entries(patches).filter(([id]) => id !== "r").map(([id, props]) => ({ op: "update", id, props }) as Op);
  const out = applyOps(ctx.doc, ops);
  assert.equal(locate(out.doc, "g")!.node.width, undefined);
  assert.equal(locate(out.doc, "b")!.node.width, 200);
});

test("groupResizePatches: varias capas pasan al otro lado del borde opuesto con el orden invertido", () => {
  const at = (x: number, w: number): GroupItem => ({ box: { x, y: 0, w, h: 50 }, center: { x: x + w / 2, y: 25 }, A: I, toParent: I, absolute: true });
  const d = {
    kind: "group-resize" as const, handle: "e" as const, start: { x: 200, y: 25 }, box: { x: 0, y: 0, w: 200, h: 50 },
    items: [
      { id: "a", item: at(0, 50), turn: { t: { rotation: 0 }, mirrors: true } },
      { id: "b", item: at(100, 100), turn: { t: { rotation: 0 }, mirrors: false } },
    ],
  };
  const { patches, box } = groupResizePatches(d, { x: -100, y: 25 }, none);
  assert.deepEqual(box, { x: -100, y: 0, w: 100, h: 50 });
  assert.deepEqual(patches, { a: { x: -25, width: 25, flipX: true }, b: { x: -100, width: 50 } });
  const flow = { ...d, items: d.items.map((i) => ({ ...i, item: { ...i.item, absolute: false } })) };
  assert.equal(groupResizePatches(flow, { x: -100, y: 25 }, none).box.w, 1);
});

test("groupPatchesFor: al cruzar, una capa girada gira al revés", () => {
  const item: GroupItem = { box: { x: 0, y: 0, w: 100, h: 100 }, center: { x: 50, y: 50 }, A: R90, toParent: I, absolute: true };
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const p = groupPatchesFor([{ id: "a", item, turn: { t: { rotation: 30 }, mirrors: false } }], box, { ...box, x: -100 }, Math.round, { x: true, y: false });
  assert.deepEqual(p, { a: { x: -100, rotation: -30 } });
});

test("groupResizePatches: pasado el borde opuesto, el imán sigue al borde del puntero", () => {
  const item: GroupItem = { box: { x: 0, y: 0, w: 200, h: 50 }, center: { x: 100, y: 25 }, A: I, toParent: I, absolute: true };
  const d = { kind: "group-resize" as const, handle: "e" as const, start: { x: 200, y: 25 }, box: { x: 0, y: 0, w: 200, h: 50 }, items: [{ id: "a", item }] };
  const asked: unknown[] = [];
  const snap = (box: { x: number; y: number; w: number; h: number }, edges: { x?: string }) => {
    asked.push(edges.x);
    return { box: edges.x === "min" && Math.abs(box.x + 100) < 5 ? { ...box, x: -100 } : box, guides: [] };
  };
  assert.deepEqual(groupResizePatches(d, { x: -98, y: 25 }, none, snap as never).box, { x: -100, y: 0, w: 100, h: 50 });
  assert.deepEqual(asked, ["min"]);
});
