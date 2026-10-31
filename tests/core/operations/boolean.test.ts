import assert from "node:assert/strict";
import { test } from "node:test";
import { booleanNode, booleanProblem, type BooleanOperation } from "../../../src/core/operations/boolean.ts";
import { clip } from "../../../src/core/operations/clip.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { PATH_D_SAFE, pathD, segmentsOf, cubicAt } from "../../../src/core/model/path.ts";
import { JavValidationError } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode, SubPath } from "../../../src/core/model/types.ts";

function docOf(children: JavNode[], other: JavNode[] = []): JavDocument {
  const doc = starterDocument();
  return { ...doc, pages: [{ ...doc.pages[0], children }, { id: "p2", name: "Otra", children: other }] };
}
const P = starterDocument().pages[0].id;
const n = (id: string, type: JavNode["type"], extra: Partial<JavNode> = {}): JavNode => ({ id, type, ...extra }) as JavNode;
const rect = (id: string, x: number, y: number, w: number, h: number, extra: Partial<JavNode> = {}) =>
  n(id, "rect", { x, y, width: w, height: h, ...extra });

/** Área con signo de cada anillo (muestreando las cúbicas), sumada: los agujeros van en sentido contrario. */
function area(paths: SubPath[]): number {
  let total = 0;
  paths.forEach((sub, i) => {
    const pts: { x: number; y: number }[] = [];
    for (const s of segmentsOf(sub, i)) for (let k = 0; k < 64; k++) pts.push(cubicAt(s, k / 64));
    let a = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!, q = pts[(k + 1) % pts.length]!;
      a += p.x * q.y - q.x * p.y;
    }
    total += a / 2;
  });
  return Math.abs(total);
}

const pointCount = (paths: SubPath[]) => paths.reduce((s, p) => s + p.points.length, 0);
const run = (doc: JavDocument, ids: string[], op: BooleanOperation) => booleanNode(doc, ids, op);
const throwsMessage = (fn: () => unknown, message: string) =>
  assert.throws(fn, (e: unknown) => e instanceof JavValidationError && e.message === message);

test("clip: adaptador con dos operandos", () => {
  const a = [[[[0, 0], [2, 0], [2, 2], [0, 2]]]] as [number, number][][][];
  const b = [[[[1, 1], [3, 1], [3, 3], [1, 3]]]] as [number, number][][][];
  assert.equal(clip("intersection", a, b).length, 1);
  assert.deepEqual(clip("difference", a, a), []);
});

test("dos cuadrados: áreas exactas de las cuatro operaciones", () => {
  const doc = docOf([rect("a", 0, 0, 100, 100), rect("b", 50, 50, 100, 100)]);
  const expected: Record<BooleanOperation, number> = { union: 17500, intersect: 2500, subtract: 7500, exclude: 15000 };
  for (const op of Object.keys(expected) as BooleanOperation[]) {
    const { node } = run(doc, ["a", "b"], op);
    assert.ok(Math.abs(area(node.paths!) - expected[op]) < 1e-6, `${op}: ${area(node.paths!)}`);
    assert.equal(node.type, "path");
    assert.equal(node.fillRule, "evenodd");
    assert.deepEqual(node.viewBox, [0, 0, node.width, node.height]);
    assert.match(pathD(node.paths!), PATH_D_SAFE);
    // Solo esquinas: ningún manejador y sin puntos colineales.
    assert.ok(node.paths!.every((s) => s.closed && s.points.every((p) => !p.in && !p.out)));
  }
  const union = run(doc, ["a", "b"], "union").node;
  assert.deepEqual([union.x, union.y, union.width, union.height], [0, 0, 150, 150]);
  assert.equal(pointCount(union.paths!), 8);
  const inter = run(doc, ["a", "b"], "intersect").node;
  assert.deepEqual([inter.x, inter.y, inter.width, inter.height], [50, 50, 50, 50]);
  assert.equal(pointCount(inter.paths!), 4);
  const exclude = run(doc, ["a", "b"], "exclude").node;
  assert.equal(exclude.paths!.length, 2);
});

test("restar usa la de abajo como base, sin importar el orden de los ids", () => {
  const doc = docOf([rect("a", 0, 0, 100, 100), rect("b", 50, 0, 100, 100)]);
  const r = run(doc, ["b", "a"], "subtract").node;
  assert.deepEqual([r.x, r.y, r.width, r.height], [0, 0, 50, 100]);
});

test("círculo ∪ cuadrado conserva las cúbicas (≤ 12 puntos)", () => {
  const doc = docOf([n("c", "ellipse", { x: 0, y: 0, width: 100, height: 100 }), rect("s", 50, 50, 100, 100)]);
  const { node } = run(doc, ["c", "s"], "union");
  const pts = node.paths!.flatMap((s) => s.points);
  assert.equal(node.paths!.length, 1);
  assert.ok(pts.length <= 12, `${pts.length} puntos`);
  assert.ok(pts.filter((p) => p.out).length >= 3, "tres cuartos de círculo siguen siendo curvas");
  assert.ok(pts.some((p) => p.type === "smooth"));
  const expected = 10000 + (Math.PI * 50 * 50 * 3) / 4;
  assert.ok(Math.abs(area(node.paths!) - expected) / expected < 0.005, `${area(node.paths!)} vs ${expected}`);
  assert.deepEqual([node.x, node.y, node.width, node.height], [0, 0, 150, 150]);
});

test("una intersección dentro de una curva lleva la curva hasta el punto de corte", () => {
  // El cuadrado corta el círculo por x = 50: medio círculo exacto.
  const doc = docOf([n("c", "ellipse", { x: 0, y: 0, width: 100, height: 100 }), rect("s", 50, -10, 100, 120)]);
  const { node } = run(doc, ["c", "s"], "intersect");
  const expected = (Math.PI * 50 * 50) / 2;
  assert.ok(Math.abs(area(node.paths!) - expected) / expected < 0.003, `${area(node.paths!)} vs ${expected}`);
  assert.ok(pointCount(node.paths!) <= 4, `${pointCount(node.paths!)} puntos`);
});

test("giro de un operando: el contorno se transforma desde el centro", () => {
  const doc = docOf([rect("a", 0, 0, 100, 100, { rotation: 45 }), rect("big", -100, -100, 400, 400)]);
  const { node } = run(doc, ["a", "big"], "intersect");
  const d = Math.SQRT2 * 100;
  assert.ok(Math.abs(node.width! as number - d) < 0.02);
  assert.ok(Math.abs((node.x ?? 0) - (50 - d / 2)) < 0.02);
  assert.ok(Math.abs(area(node.paths!) - 10000) < 1);
  assert.equal(node.rotation, undefined);
});

test("volteo de un operando: el triángulo queda reflejado", () => {
  const tri = n("t", "path", {
    x: 0, y: 0, width: 100, height: 100, viewBox: [0, 0, 100, 100], flipX: true,
    paths: [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }], closed: true }],
  });
  const doc = docOf([tri, rect("big", -10, -10, 200, 200)]);
  const pts = run(doc, ["t", "big"], "intersect").node.paths![0]!.points.map((p) => `${p.x},${p.y}`).sort();
  assert.deepEqual(pts, ["0,0", "100,0", "100,100"]);
});

test("evenodd con agujero: el agujero se respeta", () => {
  const donut = n("d", "path", {
    x: 0, y: 0, width: 100, height: 100, viewBox: [0, 0, 100, 100], fillRule: "evenodd",
    paths: [
      { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }], closed: true },
      { points: [{ x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }, { x: 25, y: 75 }], closed: true },
    ],
  });
  const doc = docOf([donut, rect("r", 200, 0, 10, 10)]);
  const { node } = run(doc, ["d", "r"], "union");
  assert.equal(node.paths!.length, 3);
  assert.ok(Math.abs(area(node.paths!) - (10000 - 2500 + 100)) < 1e-6);
  // Mismo trazado con nonzero (sin agujero): los anillos se unen.
  const solid = docOf([{ ...donut, fillRule: undefined }, rect("r", 200, 0, 10, 10)]);
  assert.ok(Math.abs(area(run(solid, ["d", "r"], "union").node.paths!) - 10100) < 1e-6);
});

test("trazado abierto: se cierra para combinarlo", () => {
  const line = n("l", "path", {
    x: 0, y: 0, width: 100, height: 100, viewBox: [0, 0, 100, 100],
    paths: [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }],
  });
  const doc = docOf([line, rect("big", -10, -10, 200, 200)]);
  assert.ok(Math.abs(area(run(doc, ["l", "big"], "intersect").node.paths!) - 5000) < 1e-6);
});

test("resultado vacío: mensajes por operación", () => {
  const apart = docOf([rect("a", 0, 0, 10, 10), rect("b", 100, 0, 10, 10)]);
  throwsMessage(() => run(apart, ["a", "b"], "intersect"), "La intersección está vacía: las formas no se tocan");
  const covered = docOf([rect("a", 10, 10, 10, 10), rect("b", 0, 0, 100, 100)]);
  throwsMessage(() => run(covered, ["a", "b"], "subtract"), "La resta lo borra todo");
  const same = docOf([rect("a", 0, 0, 10, 10), rect("b", 0, 0, 10, 10)]);
  throwsMessage(() => run(same, ["a", "b"], "exclude"), "El resultado está vacío");
});

test("booleanProblem: motivos en orden y con el copy exacto", () => {
  const doc = docOf(
    [
      rect("a", 0, 0, 10, 10),
      rect("b", 5, 5, 10, 10),
      rect("lk", 5, 5, 10, 10, { locked: true }),
      n("txt", "text", { text: "x" }),
      n("f", "frame", { x: 0, y: 0, width: 100, height: 100, children: [rect("fa", 0, 0, 10, 10)] }),
      n("al", "frame", {
        layout: "horizontal", width: 100, height: 100,
        children: [rect("flow", 0, 0, 10, 10), rect("abs", 0, 0, 10, 10, { absolute: true }), rect("abs2", 5, 5, 10, 10, { absolute: true })],
      }),
    ],
    [rect("other", 0, 0, 10, 10)],
  );
  assert.equal(booleanProblem(doc, ["a"]), "Elige al menos dos formas");
  assert.equal(booleanProblem(doc, ["a", "a"]), "Elige al menos dos formas");
  assert.equal(booleanProblem(doc, Array.from({ length: 33 }, (_, i) => `x${i}`)), "Como mucho 32 formas a la vez");
  assert.equal(booleanProblem(doc, ["a", "inst/r"]), "Es parte de una instancia: desvincúlala para combinar formas");
  assert.equal(booleanProblem(doc, ["a", "nope"]), 'No existe la capa "nope"');
  assert.equal(booleanProblem(doc, ["a", "txt"]), "Solo formas: rectángulos, elipses, polígonos, estrellas y trazados");
  assert.equal(booleanProblem(doc, ["a", "f"]), "Solo formas: rectángulos, elipses, polígonos, estrellas y trazados");
  assert.equal(booleanProblem(doc, ["a", "fa"]), "Elige capas del mismo contenedor");
  assert.equal(booleanProblem(doc, ["a", "other"]), "Elige capas del mismo contenedor");
  assert.equal(booleanProblem(doc, ["flow", "abs"]), "En un auto layout, las formas deben tener posición absoluta");
  assert.equal(booleanProblem(doc, ["a", "lk"]), "Hay capas bloqueadas");
  assert.equal(booleanProblem(doc, ["a", "b"]), null);
  assert.equal(booleanProblem(doc, ["abs", "abs2"]), null);
  // booleanNode lanza el mismo motivo.
  throwsMessage(() => run(doc, ["a", "lk"], "union"), "Hay capas bloqueadas");
});

test("estilo del operando de abajo, nombre y absolute", () => {
  const doc = docOf([
    n("al", "frame", {
      layout: "vertical", width: 300, height: 300,
      children: [
        rect("a", 0, 0, 100, 100, {
          absolute: true, fill: "$jav.coral", stroke: { color: "#000", width: 2 }, shadow: { x: 0, y: 2, blur: 4, color: "#0004" },
          opacity: 0.5, blendMode: "multiply", constraintX: "right", radius: 8, name: "Abajo",
        }),
        rect("b", 50, 50, 100, 100, { absolute: true, fill: "#00f", opacity: 1 }),
      ],
    }),
  ]);
  const r = booleanNode(doc, ["b", "a"], "union");
  assert.equal(r.parentId, "al");
  assert.equal(r.page, P);
  assert.equal(r.node.name, "Unión");
  assert.equal(r.node.fill, "$jav.coral");
  assert.deepEqual(r.node.stroke, { color: "#000", width: 2 });
  assert.deepEqual(r.node.shadow, { x: 0, y: 2, blur: 4, color: "#0004" });
  assert.equal(r.node.opacity, 0.5);
  assert.equal(r.node.blendMode, "multiply");
  assert.equal(r.node.constraintX, "right");
  assert.equal(r.node.absolute, true);
  assert.equal(r.node.radius, undefined);
  // Copia, no referencia: editar el resultado no toca el operando.
  (r.node.stroke as { width: number }).width = 9;
  assert.equal((doc.pages[0].children[0].children![0].stroke as { width: number }).width, 2);
  assert.equal(booleanNode(doc, ["a", "b"], "subtract", { name: "Mordisco" }).node.name, "Mordisco");
  for (const [op, name] of [["subtract", "Resta"], ["intersect", "Intersección"], ["exclude", "Exclusión"]] as const) {
    assert.equal(booleanNode(doc, ["a", "b"], op).node.name, name);
  }
});

test("radio de un rect y de un $var: las esquinas redondeadas entran en la forma", () => {
  const doc = docOf([rect("a", 0, 0, 100, 100, { radius: 50 }), rect("big", -10, -10, 200, 200)]);
  const circle = run(doc, ["a", "big"], "intersect").node;
  assert.ok(Math.abs(area(circle.paths!) - Math.PI * 2500) / (Math.PI * 2500) < 0.01);
  const withVar = docOf([rect("a", 0, 0, 100, 100, { radius: "$t.round" }), rect("big", -10, -10, 200, 200)]);
  withVar.variables = { ...withVar.variables, "t.round": { type: "number", value: 50 } };
  assert.ok(Math.abs(area(run(withVar, ["a", "big"], "intersect").node.paths!) - area(circle.paths!)) < 1e-6);
});

test("índice de inserción: el del operando de arriba sin los operandos", () => {
  const doc = docOf([rect("x", 0, 0, 1, 1), rect("a", 0, 0, 10, 10), rect("y", 0, 0, 1, 1), rect("b", 5, 5, 10, 10), rect("z", 0, 0, 1, 1)]);
  const r = run(doc, ["b", "a"], "union");
  assert.equal(r.parentId, null);
  assert.equal(r.index, 2); // [x, y, z] → entre y y z, donde estaba b
});

test("topes: puntos del resultado y vértices aplanados", () => {
  const zigzag = (count: number): SubPath => ({
    points: Array.from({ length: count }, (_, i) => ({ x: i * 0.5, y: i % 2 ? 10 : 0 })),
    closed: true,
  });
  const many = n("z", "path", { x: 0, y: 0, width: 3000, height: 10, viewBox: [0, 0, 3000, 10], paths: [zigzag(6000)] });
  const doc = docOf([many, rect("r", -100, -100, 10, 10)]);
  assert.throws(() => run(doc, ["z", "r"], "union"), (e: unknown) =>
    e instanceof JavValidationError && /^El resultado tiene demasiados puntos \(\d+; máximo 5000\)$/.test(e.message));
  const huge = n("h", "path", { x: 0, y: 0, width: 25001, height: 10, viewBox: [0, 0, 25001, 10], paths: [zigzag(50_002)] });
  throwsMessage(() => run(docOf([huge, rect("r", -100, -100, 10, 10)]), ["h", "r"], "union"),
    "Formas demasiado complejas para combinarlas (más de 50 000 vértices)");
});

test("no modifica el documento", () => {
  const doc = docOf([rect("a", 0, 0, 100, 100), n("e", "ellipse", { x: 50, y: 50, width: 100, height: 100 })]);
  const before = JSON.stringify(doc);
  run(doc, ["a", "e"], "exclude");
  assert.equal(JSON.stringify(doc), before);
});
