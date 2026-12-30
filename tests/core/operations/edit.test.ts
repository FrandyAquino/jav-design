import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Bounds,
  CLIPBOARD_MARK,
  type ClipboardPayload,
  alignBlocker,
  alignOps,
  alignToParentOps, arrangeOps, flowStepOps,
  detachOps,
  distributeOps,
  groupOps,
  nodeIdsText,
  parseNodeIdsText,
  pasteOps,
  reorderIndex,
  ungroupOps,
} from "../../../src/core/operations/edit.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { blankDocument, starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { apply, nodeMatrix } from "../../../src/core/model/transform.ts";

function freeDoc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 100, y: 100, width: 50, height: 50 } },
    { op: "insert", node: { id: "b", type: "rect", x: 200, y: 100, width: 50, height: 50 } },
  ]).doc;
}

test("pegar en la raíz desplaza y regenera ids", () => {
  const doc = freeDoc();
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "a")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next, changed } = applyOps(doc, pasteOps(doc, payload, null));
  const copy = locate(next, changed[0])!.node;
  assert.notEqual(copy.id, "a");
  assert.equal(copy.x, 124);
});

test("pegar en auto-layout quita x/y", () => {
  const doc = freeDoc();
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "a")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next } = applyOps(doc, pasteOps(doc, payload, "stats"));
  const last = locate(next, "stats")!.node.children!.at(-1)!;
  assert.equal(last.x, undefined);
});

test("agrupar libre conserva posiciones visuales y desagrupar las restaura", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, false));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.x, g.y, g.width, g.height], [100, 100, 150, 50]);
  assert.deepEqual([locate(grouped.doc, "b")!.node.x, locate(grouped.doc, "b")!.node.y], [100, 0]);

  const back = applyOps(grouped.doc, ungroupOps(grouped.doc, g.id, {})).doc;
  assert.equal(locate(back, g.id), null);
  assert.deepEqual([locate(back, "b")!.node.x, locate(back, "b")!.node.y], [200, 100]);
});

test("auto-layout deduce dirección y gap", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const r = applyOps(doc, groupOps(doc, ["b", "a"], bounds, true));
  const g = locate(r.doc, r.bindings.group)!.node;
  assert.equal(g.layout, "horizontal");
  assert.equal(g.gap, 50);
  assert.deepEqual(g.children!.map((c) => c.id), ["a", "b"]);
  assert.equal(g.children![0].x, undefined);
});

test("agrupar exige el mismo padre", () => {
  const doc = freeDoc();
  assert.throws(() => groupOps(doc, ["a", "stats"], {}, false), /mismo padre/);
});

function alignDoc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 0, y: 0, width: 20, height: 10 } },
    { op: "insert", node: { id: "b", type: "rect", x: 50, y: 30, width: 40, height: 30 } },
    { op: "insert", node: { id: "c", type: "rect", x: 200, y: 100, width: 10, height: 20 } },
  ]).doc;
}
const alignBounds = {
  a: { x: 0, y: 0, w: 20, h: 10 },
  b: { x: 50, y: 30, w: 40, h: 30 },
  c: { x: 200, y: 100, w: 10, h: 20 },
};
const props = (ops: ReturnType<typeof alignOps>) =>
  Object.fromEntries(ops.map((o) => (o.op === "update" ? [o.id, o.props] : ["?", null])));

test("alinear cada modo al rectángulo envolvente", () => {
  const doc = alignDoc();
  const ids = ["a", "b", "c"];
  // Envolvente: x 0–210, y 0–120. "a" ya está a la izquierda/arriba: no se emite.
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "left")), { b: { x: 0 }, c: { x: 0 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "right")), { a: { x: 190 }, b: { x: 170 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "hcenter")), { a: { x: 95 }, b: { x: 85 }, c: { x: 100 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "top")), { b: { y: 0 }, c: { y: 0 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "bottom")), { a: { y: 110 }, b: { y: 90 } });
  assert.deepEqual(props(alignOps(doc, ids, alignBounds, "vcenter")), { a: { y: 55 }, b: { y: 45 }, c: { y: 50 } });
  // Se aplica sin errores y queda alineado.
  const next = applyOps(doc, alignOps(doc, ids, alignBounds, "left")).doc;
  assert.deepEqual(ids.map((id) => locate(next, id)!.node.x), [0, 0, 0]);
});

test("alinear usa x/y del nodo si no hay medida y redondea", () => {
  const doc = alignDoc();
  const ops = alignOps(doc, ["a", "b"], { a: { x: 0, y: 0, w: 21, h: 10 }, b: alignBounds.b }, "hcenter");
  // Envolvente 0–90, centro 45: a → 45 − 10.5 = 34.5 → 35.
  assert.deepEqual(props(ops), { a: { x: 35 }, b: { x: 25 } });
  assert.deepEqual(props(alignOps(doc, ["a", "c"], {}, "left")), { c: { x: 0 } });
});

test("alinear y distribuir no adivinan medidas no numéricas sin bounds", () => {
  const doc = applyOps(alignDoc(), [{ op: "update", id: "b", props: { width: "fill" } }]).doc;
  // "b" mide "fill" y no hay medida: todo o nada, no se alinea con ancho 0.
  assert.deepEqual(alignOps(doc, ["a", "b", "c"], {}, "right"), []);
  assert.deepEqual(distributeOps(doc, ["a", "b", "c"], {}, "h"), []);
  // Con la medida real sí se alinea.
  assert.deepEqual(props(alignOps(doc, ["a", "b", "c"], alignBounds, "left")), { b: { x: 0 }, c: { x: 0 } });
});

test("distribuir reparte el espacio entre bordes y fija los extremos", () => {
  const doc = alignDoc();
  // Tramo x 0–210, tamaños 70 → hueco (210 − 70) / 2 = 70: b en 90.
  assert.deepEqual(props(distributeOps(doc, ["c", "a", "b"], alignBounds, "h")), { b: { x: 90 } });
  // Tramo y 0–120, tamaños 60 → hueco 30: b en 40.
  assert.deepEqual(props(distributeOps(doc, ["a", "b", "c"], alignBounds, "v")), { b: { y: 40 } });
  assert.deepEqual(distributeOps(doc, ["a", "b"], alignBounds, "h"), []);
});

test("alinear y distribuir excluyen selecciones no alineables", () => {
  const doc = applyOps(alignDoc(), [
    { op: "insert", node: { id: "f", type: "frame", x: 400, y: 0, width: 200, height: 200, children: [
      { id: "f1", type: "rect", x: 10, y: 10, width: 10, height: 10 },
      { id: "f2", type: "rect", x: 50, y: 60, width: 10, height: 10 },
    ] } },
  ]).doc;
  // Padres distintos.
  assert.match(alignBlocker(doc, ["a", "f1"])!, /mismo padre/);
  assert.deepEqual(alignOps(doc, ["a", "f1"], {}, "left"), []);
  // Hermanos dentro de un frame libre: sí, en coordenadas locales.
  assert.equal(alignBlocker(doc, ["f1", "f2"]), null);
  assert.deepEqual(props(alignOps(doc, ["f1", "f2"], {}, "left")), { f2: { x: 10 } });
  // Auto-layout: x/y no cuentan.
  const kids = locate(doc, "stats")!.node.children!.map((c) => c.id);
  assert.match(alignBlocker(doc, kids)!, /auto layout/);
  assert.deepEqual(alignOps(doc, kids, {}, "left"), []);
  assert.deepEqual(distributeOps(doc, kids, {}, "h"), []);
  // Ids de instancias se descartan: con uno solo propio no hay nada que alinear.
  assert.ok(alignBlocker(doc, ["a", "inst/btn-label"]));
  assert.deepEqual(alignOps(doc, ["a", "inst/btn-label"], {}, "left"), []);
  assert.deepEqual(props(alignOps(doc, ["a", "b", "inst/x"], alignBounds, "top")), { b: { y: 0 } });
});

test("alignBlocker acepta lecturas indexadas sin recorrer de nuevo los contenedores ordinarios", () => {
  const doc = freeDoc();
  const ids = ["a", "b", "stat-1", "stat-2", "stats", "missing"];
  const index = new Map(ids.map(id => [id, locate(doc, id)]));
  const lookup: typeof locate = (_doc, id) => index.get(id) ?? null;
  const guarded = new Proxy(doc, { get(target, key, receiver) {
    if (key === "pages") throw new Error("La selección ordinaria ya está indexada");
    return Reflect.get(target, key, receiver);
  } });
  for (const selected of [[], ["a"], ["a", "b"], ["a", "missing"], ["a", "stat-1"], ["stat-1", "stat-2"], ["a", "inst/label"]]) {
    assert.equal(alignBlocker(guarded, selected, lookup), alignBlocker(doc, selected), selected.join(","));
  }
});

test("reorderIndex compensa al mover hacia abajo", () => {
  const sibs = [{ id: "x" }, { id: "y" }, { id: "z" }] as never;
  assert.equal(reorderIndex(sibs, "x", 3), 2);
  assert.equal(reorderIndex(sibs, "z", 0), 0);
});

test("orden de apilado: al frente, al fondo y un paso, por grupo de hermanos", () => {
  const base = applyOps(freeDoc(), [
    { op: "insert", node: { id: "c", type: "rect", x: 0, y: 0, width: 10, height: 10 } },
    { op: "insert", node: { id: "d", type: "rect", x: 0, y: 0, width: 10, height: 10 } },
  ]).doc;
  const order = (doc: JavDocument) => doc.pages[0]!.children.map((n) => n.id).filter((id) => ["a", "b", "c", "d"].includes(id));
  const run = (ids: string[], mode: Parameters<typeof arrangeOps>[2]) => order(applyOps(base, arrangeOps(base, ids, mode)).doc);
  assert.deepEqual(order(base), ["a", "b", "c", "d"]);
  assert.deepEqual(run(["a", "c"], "front"), ["b", "d", "a", "c"]);
  assert.deepEqual(run(["b", "d"], "back"), ["b", "d", "a", "c"]);
  assert.deepEqual(run(["a"], "forward"), ["b", "a", "c", "d"]);
  assert.deepEqual(arrangeOps(base, ["c", "d"], "forward"), [], "ya están encima: nada que mover");
  assert.deepEqual(run(["b", "c"], "backward"), ["b", "c", "a", "d"]);
  assert.deepEqual(arrangeOps(base, ["d"], "front"), []);
});

test("desvincular una instancia la convierte en frame con sus cambios e ids nuevos", () => {
  const doc = starterDocument();
  const { doc: next } = applyOps(doc, detachOps(doc, "cta"));
  const node = locate(next, "cta")!.node;
  assert.equal(node.type, "frame");
  assert.equal(node.reusable, undefined);
  assert.equal(node.ref, undefined);
  const label = node.children!.find((c) => c.type === "text")!;
  assert.equal(label.text, "Nuevo diseño");
  assert.ok(!label.id.includes("/"));
  assert.notEqual(label.id, "btn-label");
  assert.throws(() => detachOps(doc, "jav-button"), /instancia/);
});

test("locked se valida como booleano y pasa a la instancia", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true } }]).doc;
  assert.equal(locate(doc, "cta")!.node.locked, true);
  assert.throws(() => applyOps(doc, [{ op: "update", id: "cta", props: { locked: "sí" } }]));
});

test("nodeIdsText escribe un `Node ID:` por nodo y parseNodeIdsText lo lee de vuelta", () => {
  assert.equal(nodeIdsText(["e9gsb7"]), "Node ID: e9gsb7");
  assert.equal(nodeIdsText(["a", "b"]), "Node ID: a\nNode ID: b");
  assert.deepEqual(parseNodeIdsText("Node ID: a\r\nNode ID: b\n"), ["a", "b"]);
  assert.equal(parseNodeIdsText("hola"), null);
  assert.equal(parseNodeIdsText("Node ID: a\notra cosa"), null);
  assert.equal(parseNodeIdsText(""), null);
});

// ---------- Spec 013 · rotación y volteo (D9) ----------

test("agrupar un hijo girado: x/y de su caja sin girar; el grupo envuelve la AABB", () => {
  const doc = applyOps(starterDocument(), [
    { op: "insert", node: { id: "a", type: "rect", x: 100, y: 100, width: 100, height: 50, rotation: 90 } },
    { op: "insert", node: { id: "b", type: "rect", x: 300, y: 100, width: 50, height: 50 } },
  ]).doc;
  const bounds = {
    a: { x: 125, y: 75, w: 50, h: 100, inner: { x: 100, y: 100, w: 100, h: 50 } },
    b: { x: 300, y: 100, w: 50, h: 50 },
  };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, false));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.x, g.y, g.width, g.height], [125, 75, 225, 100]);
  const a = locate(grouped.doc, "a")!.node;
  assert.deepEqual([a.x, a.y, a.rotation], [-25, 25, 90]);
  assert.deepEqual([locate(grouped.doc, "b")!.node.x, locate(grouped.doc, "b")!.node.y], [175, 25]);
});

/** Centro visual de un hijo de frame libre girado/volteado, en el padre del frame. */
function visualCenter(frame: JavNode, child: JavNode) {
  const fw = frame.width as number;
  const fh = frame.height as number;
  const d = apply(nodeMatrix(frame), { x: child.x! + (child.width as number) / 2 - fw / 2, y: child.y! + (child.height as number) / 2 - fh / 2 });
  return { x: frame.x! + fw / 2 + d.x, y: frame.y! + fh / 2 + d.y };
}

test("desagrupar un frame girado compone la rotación y no mueve el centro visual", () => {
  const doc = applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        id: "f", type: "frame", x: 40, y: 60, width: 200, height: 100, rotation: 90,
        children: [
          { id: "c", type: "rect", x: 10, y: 20, width: 50, height: 30 },
          { id: "d", type: "rect", x: 120, y: 40, width: 40, height: 40, rotation: -90, flipX: true },
        ],
      },
    },
  ]).doc;
  const frame = locate(doc, "f")!.node;
  const before = { c: visualCenter(frame, locate(doc, "c")!.node), d: visualCenter(frame, locate(doc, "d")!.node) };
  const next = applyOps(doc, ungroupOps(doc, "f", {})).doc;
  assert.equal(locate(next, "f"), null);
  const c = locate(next, "c")!.node;
  const d = locate(next, "d")!.node;
  assert.equal(c.rotation, 90);
  // −90 + 90 = 0 → la clave se quita; el volteo del hijo se conserva.
  assert.equal(d.rotation, undefined);
  assert.equal(d.flipX, true);
  for (const [n, want] of [[c, before.c], [d, before.d]] as const) {
    assert.ok(Math.abs(n.x! + (n.width as number) / 2 - want.x) <= 0.5, `${n.id} x`);
    assert.ok(Math.abs(n.y! + (n.height as number) / 2 - want.y) <= 0.5, `${n.id} y`);
  }
});

test("desagrupar un frame volteado: el volteo se compone y dos volteos se anulan", () => {
  const doc = applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        id: "f", type: "frame", x: 0, y: 0, width: 100, height: 100, flipX: true,
        children: [
          { id: "c", type: "rect", x: 0, y: 0, width: 20, height: 20, rotation: 10 },
          { id: "d", type: "rect", x: 0, y: 0, width: 20, height: 20, flipX: true },
        ],
      },
    },
  ]).doc;
  const next = applyOps(doc, ungroupOps(doc, "f", {})).doc;
  const c = locate(next, "c")!.node;
  assert.deepEqual([c.rotation, c.flipX, c.x, c.y], [-10, true, 80, 0]);
  const d = locate(next, "d")!.node;
  assert.equal(d.flipX, undefined);
});

test("desagrupar sin transformación: las mismas ops de siempre (sin claves de rotación)", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, false));
  const ops = ungroupOps(grouped.doc, grouped.bindings.group, {});
  for (const op of ops) if (op.op === "update") assert.deepEqual(Object.keys(op.props as object), ["x", "y"]);
});

test("pegar con bounds usa la caja sin girar (inner) si viene", () => {
  const doc = freeDoc();
  const node = { ...locate(doc, "a")!.node };
  delete node.x;
  delete node.y;
  const payload = {
    kind: CLIPBOARD_MARK,
    nodes: [node],
    bounds: { a: { x: 10, y: 10, w: 70, h: 70, inner: { x: 20, y: 30, w: 50, h: 50 } } },
  } satisfies ClipboardPayload;
  const op = pasteOps(doc, payload, null)[0] as { node: { x: number; y: number } };
  assert.deepEqual([op.node.x, op.node.y], [44, 54]);
});

test("alinear: hijos absolutos de un mismo auto layout sí; mezcla con uno en flujo, no (spec 015 · D2)", () => {
  const doc = applyOps(starterDocument(), [
    { op: "insert", node: { id: "card", type: "frame", layout: "vertical", width: 300, height: 200, children: [
      { id: "flow", type: "rect", width: 50, height: 50 },
      { id: "abs1", type: "rect", absolute: true, x: 10, y: 10, width: 20, height: 20 },
      { id: "abs2", type: "rect", absolute: true, x: 100, y: 40, width: 20, height: 20 },
    ] } },
  ]).doc;
  assert.equal(alignBlocker(doc, ["abs1", "abs2"]), null);
  assert.deepEqual(props(alignOps(doc, ["abs1", "abs2"], {}, "left")), { abs2: { x: 10 } });
  assert.match(alignBlocker(doc, ["abs1", "flow"])!, /auto layout/);
  assert.match(alignBlocker(doc, ["flow", "abs1"])!, /auto layout/);
  assert.deepEqual(alignOps(doc, ["abs1", "flow"], {}, "left"), []);
});

/** Auto layout con una capa en el flujo y dos `absolute` (spec 015). */
function absDoc(): JavDocument {
  return applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        id: "row",
        type: "frame",
        x: 0,
        y: 0,
        width: 400,
        height: 100,
        layout: "horizontal",
        children: [
          { id: "flow", type: "rect", width: 50, height: 50 },
          { id: "b1", type: "rect", absolute: true, x: 10, y: 10, width: 20, height: 20 },
          { id: "b2", type: "rect", absolute: true, x: 60, y: 10, width: 20, height: 20 },
        ],
      },
    },
  ]).doc;
}

test("pegar una capa absolute en un auto layout la mete en el flujo (sin x/y ni absolute)", () => {
  const doc = absDoc();
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "b1")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next } = applyOps(doc, pasteOps(doc, payload, "row"));
  const last = locate(next, "row")!.node.children!.at(-1)!;
  assert.deepEqual([last.x, last.y, last.absolute], [undefined, undefined, undefined]);
});

test("agrupar capas absolute de un auto layout: grupo absolute con su caja y los hijos libres dentro", () => {
  const doc = absDoc();
  const bounds = { b1: { x: 10, y: 10, w: 20, h: 20 }, b2: { x: 60, y: 10, w: 20, h: 20 } };
  const grouped = applyOps(doc, groupOps(doc, ["b1", "b2"], bounds, false));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.absolute, g.x, g.y, g.width, g.height, g.layout], [true, 10, 10, 70, 20, undefined]);
  const b2 = locate(grouped.doc, "b2")!.node;
  assert.deepEqual([b2.absolute, b2.x, b2.y], [undefined, 50, 0]);

  // Desagrupar: vuelven a ser absolute en el auto layout, en el mismo sitio.
  const back = applyOps(grouped.doc, ungroupOps(grouped.doc, g.id, {})).doc;
  const again = locate(back, "b2")!.node;
  assert.deepEqual([again.absolute, again.x, again.y], [true, 60, 10]);
});

test("agrupar una capa en el flujo con una absolute: el grupo va al flujo y nadie queda absolute", () => {
  const doc = absDoc();
  const grouped = applyOps(doc, groupOps(doc, ["flow", "b1"], {}, false));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.equal(g.absolute, undefined);
  assert.equal(g.layout, "horizontal");
  const b1 = locate(grouped.doc, "b1")!.node;
  assert.deepEqual([b1.absolute, b1.x, b1.y], [undefined, undefined, undefined]);
});

// --- spec 016 · D4: groupOps(kind) y grupos ---

test("groupOps \"frame\" = el booleano false: frame libre «Frame» del tamaño de la selección", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  assert.deepEqual(groupOps(doc, ["a", "b"], bounds, "frame"), groupOps(doc, ["a", "b"], bounds, false));
  assert.deepEqual(groupOps(doc, ["a", "b"], bounds, "autoLayout"), groupOps(doc, ["a", "b"], bounds, true));
  const g = locate(applyOps(doc, groupOps(doc, ["a", "b"], bounds, "frame")).doc, "a")!.parent!;
  assert.deepEqual([g.type, g.name, g.width, g.height], ["frame", "Frame", 150, 50]);
});

test("groupOps \"group\" en la raíz: x/y del grupo = AABB, hijos relativos, sin width/height", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, "group"));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.type, g.name, g.x, g.y, g.width, g.height], ["group", "Grupo", 100, 100, undefined, undefined]);
  assert.deepEqual(g.children!.map((c) => [c.id, c.x, c.y]), [["a", 0, 0], ["b", 100, 0]]);
});

test("groupOps \"group\" con hijos en el flujo de un auto layout: grupo en el flujo, hijos con x/y medidos", () => {
  const doc = applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        id: "row", type: "frame", x: 0, y: 0, layout: "horizontal", gap: 10,
        children: [
          { id: "p", type: "rect", width: 30, height: 30 },
          { id: "q", type: "rect", width: 40, height: 20 },
          { id: "s", type: "rect", width: 10, height: 10 },
        ],
      },
    },
  ]).doc;
  const bounds = { q: { x: 40, y: 0, w: 40, h: 20 }, s: { x: 90, y: 0, w: 10, h: 10 } };
  const grouped = applyOps(doc, groupOps(doc, ["s", "q"], bounds, "group"));
  const row = locate(grouped.doc, "row")!.node;
  const g = row.children![1];
  assert.deepEqual([g.type, g.x, g.y, g.absolute], ["group", undefined, undefined, undefined]);
  assert.deepEqual(g.children!.map((c) => [c.id, c.x, c.y]), [["q", 0, 0], ["s", 50, 0]]);
});

test("groupOps \"group\" con capas absolute en un auto layout: grupo absolute; fill → número medido", () => {
  const doc = absDoc();
  const bounds = { b1: { x: 10, y: 10, w: 20, h: 20 }, b2: { x: 60, y: 10, w: 20, h: 20 } };
  const grouped = applyOps(doc, groupOps(doc, ["b1", "b2"], bounds, "group"));
  const g = locate(grouped.doc, grouped.bindings.group)!.node;
  assert.deepEqual([g.type, g.absolute, g.x, g.y], ["group", true, 10, 10]);
  const b2 = locate(grouped.doc, "b2")!.node;
  assert.deepEqual([b2.absolute, b2.x, b2.y], [undefined, 50, 0]);

  const withFill = applyOps(starterDocument(), [
    { op: "insert", node: { id: "f", type: "frame", x: 0, y: 0, width: 300, height: 200, children: [
      { id: "w", type: "rect", x: 10, y: 10, width: "fill", height: 40 },
    ] } },
  ]).doc;
  const ops = groupOps(withFill, ["w"], { w: { x: 10, y: 10, w: 300, h: 40 } }, "group");
  const after = applyOps(withFill, ops).doc;
  assert.deepEqual([locate(after, "w")!.node.width, locate(after, "w")!.parent!.type], [300, "group"]);
});

test("ungroupOps de un grupo libre: los hijos vuelven a su sitio y el grupo se borra", () => {
  const doc = freeDoc();
  const bounds = { a: { x: 100, y: 100, w: 50, h: 50 }, b: { x: 200, y: 100, w: 50, h: 50 } };
  const grouped = applyOps(doc, groupOps(doc, ["a", "b"], bounds, "group"));
  const id = grouped.bindings.group;
  const back = applyOps(grouped.doc, ungroupOps(grouped.doc, id, {})).doc;
  assert.equal(locate(back, id), null);
  assert.deepEqual(["a", "b"].map((k) => [locate(back, k)!.node.x, locate(back, k)!.node.y]), [[100, 100], [200, 100]]);
  assert.throws(() => ungroupOps(back, "a", {}), /solo se pueden desagrupar frames y grupos/);
});

test("ungroupOps de un grupo girado: el centro visual de cada hijo se conserva", () => {
  const doc = applyOps(starterDocument(), [
    {
      op: "insert",
      node: {
        id: "g", type: "group", x: 40, y: 60, rotation: 30,
        children: [
          { id: "c", type: "rect", x: 0, y: 0, width: 50, height: 30 },
          { id: "d", type: "rect", x: 150, y: 70, width: 50, height: 30 },
        ],
      },
    },
  ]).doc;
  // Caja del grupo = unión de los hijos (200×100), como la mide el editor.
  const group = { ...locate(doc, "g")!.node, width: 200, height: 100 };
  const before = { c: visualCenter(group, locate(doc, "c")!.node), d: visualCenter(group, locate(doc, "d")!.node) };
  const measured: Record<string, Bounds>[] = [{ g: { x: 0, y: 0, w: 0, h: 0, inner: { x: 40, y: 60, w: 200, h: 100 } } }, {}];
  for (const childBounds of measured) {
    const next = applyOps(doc, ungroupOps(doc, "g", childBounds)).doc;
    assert.equal(locate(next, "g"), null);
    for (const k of ["c", "d"] as const) {
      const n = locate(next, k)!.node;
      assert.equal(n.rotation, 30);
      assert.ok(Math.abs(n.x! + 25 - before[k].x) <= 0.5, `${k} x`);
      assert.ok(Math.abs(n.y! + 15 - before[k].y) <= 0.5, `${k} y`);
    }
  }
});

test("pegar dentro de un grupo: libre, con desplazamiento", () => {
  const doc = applyOps(freeDoc(), [
    { op: "insert", node: { id: "g", type: "group", x: 0, y: 0, children: [{ id: "c", type: "rect", x: 0, y: 0, width: 10, height: 10 }] } },
  ]).doc;
  const payload = { kind: CLIPBOARD_MARK, nodes: [locate(doc, "c")!.node], bounds: {} } satisfies ClipboardPayload;
  const { doc: next } = applyOps(doc, pasteOps(doc, payload, "g"));
  const last = locate(next, "g")!.node.children!.at(-1)!;
  assert.deepEqual([last.x, last.y], [24, 24]);
  assert.throws(() => pasteOps(doc, payload, "a"), /frame o un grupo/);
});

test("flowStepOps: la flecha cambia el orden en un auto layout y salta lo que no ocupa sitio", () => {
  const kid = (id: string, extra = {}) => ({ id, type: "rect", width: 10, height: 10, ...extra });
  const doc = applyOps(blankDocument("Flujo"), [
    { op: "insert", parent: null, node: { id: "v", type: "frame", layout: "vertical", children: [kid("a"), kid("oculta", { visible: false }), kid("libre", { absolute: true }), kid("b"), kid("c")] } },
    { op: "insert", parent: null, node: { id: "n", type: "frame", children: [kid("z")] } },
  ] as Op[]).doc;
  const after = (ids: string[], dx: number, dy: number) => {
    const ops = flowStepOps(doc, ids, dx, dy);
    return ops && applyOps(doc, ops).doc.pages[0]!.children[0]!.children!.filter((n) => n.visible !== false && !n.absolute).map((n) => n.id).join("");
  };
  assert.equal(after(["a"], 0, 1), "bac");
  assert.equal(after(["b"], 0, -1), "bac");
  assert.equal(after(["a", "b"], 0, 1), "cab");
  assert.equal(after(["b", "c"], 0, -1), "bca");
  // Solo viaja la elegida, atada a su contenedor: si otra persona se llevó la hermana, nadie la trae de vuelta.
  assert.deepEqual(flowStepOps(doc, ["a"], 0, 1)?.map((op) => op.op === "move" && [op.id, op.expectedParent]), [["a", "v"]]);
  // En el extremo no hace nada; en la otra dirección, libre o sin flujo, no es cosa suya.
  assert.deepEqual(flowStepOps(doc, ["a"], 0, -1), []);
  assert.equal(flowStepOps(doc, ["a"], 1, 0), null);
  assert.equal(flowStepOps(doc, ["libre"], 0, 1), null);
  assert.equal(flowStepOps(doc, ["z"], 0, 1), null);
  assert.equal(flowStepOps(doc, ["a", "z"], 0, 1), null);
});

test("alignToParentOps: una sola capa se alinea con el frame que la contiene", () => {
  const doc = applyOps(blankDocument("Alinear"), [{ op: "insert", parent: null, node: { id: "f", type: "frame", width: 400, height: 300, children: [{ id: "a", type: "rect", x: 10, y: 20, width: 100, height: 50 }] } }] as Op[]).doc;
  const at = (mode: Parameters<typeof alignToParentOps>[4]) => (alignToParentOps(doc, "a", undefined, { w: 400, h: 300 }, mode)[0] as { props: unknown } | undefined)?.props;
  assert.deepEqual(["left", "hcenter", "right", "top", "vcenter", "bottom"].map((m) => at(m as "left")), [{ x: 0 }, { x: 150 }, { x: 300 }, { y: 0 }, { y: 125 }, { y: 250 }]);
});
